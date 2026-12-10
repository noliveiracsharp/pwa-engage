import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { calcularRescisao, type Contratacao, type TituloRec } from "./rescisao";
const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12,"0")}`;
const emp=id(1), cliente=id(2), oferta=id(10), outra=id(11);
async function painel() { return (await db.query<{d:{contratacoes:Contratacao[];titulos:TituloRec[];contrato:Contratacao}}>("SELECT fn_contrato_cliente_ver($1,$2) d",[cliente,emp])).rows[0]!.d; }
async function status(n: number) { return (await db.query<{status:string}>("SELECT status FROM financeiro_titulos WHERE id=$1",[id(n)])).rows[0]?.status; }
describe("Rescisão por contratação — SQL reaplicável", () => {
 beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE FUNCTION cond_atend_eh_gestor(c uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
  CREATE SCHEMA auth; CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${id(3)}'::uuid $$;
  CREATE FUNCTION fin_rpc_empresa(e uuid) RETURNS uuid LANGUAGE sql AS $$ SELECT CASE WHEN e='${emp}'::uuid THEN e END $$;
  CREATE TABLE empresas(id uuid PRIMARY KEY,nome_fantasia text); CREATE TABLE parceiros(id uuid PRIMARY KEY,empresa_id uuid);
  CREATE TABLE kanban_etapas(id uuid PRIMARY KEY,descricao text,etapa_ganha boolean);
  CREATE TABLE orcamentos(id uuid PRIMARY KEY,empresa_id uuid,parceiro_id uuid,numero text,created_at timestamptz DEFAULT now(),situacao text,kanban_etapa_id uuid,total_recorrente numeric,total_liquido numeric,dt_primeiro_faturamento date,vigencia_meses int,taxa_instalacao numeric,prazo_indeterminado boolean);
  CREATE TABLE financeiro_titulos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),empresa_id uuid,parceiro_id uuid,tipo text,status text,descricao text,categoria text,vencimento date,valor numeric,valor_pago numeric DEFAULT 0,origem_tipo text,origem_id uuid,parcela_n int);
  INSERT INTO empresas VALUES('${emp}','Empresa'),('${cliente}','Cliente'); INSERT INTO parceiros VALUES('${cliente}','${emp}');
  INSERT INTO kanban_etapas VALUES('${id(4)}','Fechamento',true);
  INSERT INTO orcamentos(id,empresa_id,parceiro_id,numero,situacao,kanban_etapa_id,total_recorrente,total_liquido,dt_primeiro_faturamento,vigencia_meses,taxa_instalacao) VALUES
  ('${oferta}','${emp}','${cliente}','2026-0010','Ativação',NULL,400,1000,'2025-01-01',36,1500),
  ('${outra}','${emp}','${cliente}','2026-0011','Fechamento','${id(4)}',600,0,'2025-01-01',24,2000),
  ('${id(12)}','${emp}','${cliente}','2026-0012','Ativação',NULL,0,2230,'2025-01-01',36,0),
  ('${id(13)}','${emp}','${cliente}','2026-0013','Ativação',NULL,0,3000,'2025-01-01',36,0),
  ('${id(14)}','${emp}','${cliente}','2026-0014','Em andamento',NULL,900,0,'2025-01-01',36,0);
  INSERT INTO financeiro_titulos(id,empresa_id,parceiro_id,tipo,status,categoria,vencimento,valor,origem_tipo,origem_id) VALUES
  ('${id(20)}','${emp}','${cliente}','receber','aberto','Mensalidade de contrato','2027-01-05',400,'oferta','${oferta}'),
  ('${id(21)}','${emp}','${cliente}','receber','aberto','Mensalidade de contrato','2027-02-05',400,'oferta','${oferta}'),
  ('${id(22)}','${emp}','${cliente}','receber','aberto','Implantação / Venda','2027-02-05',1000,'oferta','${oferta}'),
  ('${id(23)}','${emp}','${cliente}','receber','aberto','Mensalidade de contrato','2027-02-05',600,'oferta','${outra}'),
  ('${id(24)}','${emp}','${cliente}','receber','aberto','Serviço avulso','2027-02-05',500,'oferta','${id(13)}'),
  ('${id(25)}','${emp}','${cliente}','receber','aberto','Venda de produtos','2027-02-05',446,'oferta','${id(12)}'),
  ('${id(26)}','${emp}','${cliente}','receber','aberto','Mensalidade de contrato','2027-03-05',400,'oferta','${oferta}');
  UPDATE financeiro_titulos SET valor_pago=100 WHERE id='${id(26)}';`);
  await db.exec(await readFile(new URL("../../supabase/sql/conectcon-rescisao-contratual.sql",import.meta.url),"utf8"));
  const sql=await readFile(new URL("../../supabase/sql/conectcon-rescisao-contratacoes.sql",import.meta.url),"utf8");
  await db.exec(sql); await db.exec(sql);
 }, 30000);
 afterAll(async()=>{await db.close();});
 it("lista todas as contratações ganhas e não escolhe uma entre dois contratos mensais",async()=>{
  const p=await painel(); expect(p.contratacoes).toHaveLength(4); expect(p.contratacoes.filter(c=>c.apto)).toHaveLength(2); expect(p.contrato.mensalidade).toBe(0);
  expect(p.contratacoes.find(c=>c.oferta_id===id(12))?.saldo_pontual).toBe(446);
 });
 it("reconhece etapa_ganha sem depender de uma coluna ganha",async()=>{
  const p=await painel();expect(p.contratacoes.find(c=>c.oferta_id===outra)?.apto).toBe(true);
  await db.exec("BEGIN; UPDATE kanban_etapas SET etapa_ganha=false;");
  try { expect((await painel()).contratacoes.some(c=>c.oferta_id===outra)).toBe(true);
   await db.query("DELETE FROM financeiro_titulos WHERE origem_id=$1",[outra]);
   expect((await painel()).contratacoes.some(c=>c.oferta_id===outra)).toBe(false);
  } finally { await db.exec("ROLLBACK"); }
 });
 it("instala sem etapa_ganha em base antiga e mantém Ofertas ativadas ou faturadas",async()=>{
  await db.exec("BEGIN; ALTER TABLE kanban_etapas DROP COLUMN etapa_ganha;");
  try {
   const sql=await readFile(new URL("../../supabase/sql/conectcon-rescisao-contratacoes.sql",import.meta.url),"utf8");
   // O arquivo contém BEGIN/COMMIT: recriar apenas a função dentro da transação de teste.
   const inicio=sql.indexOf("CREATE OR REPLACE FUNCTION public.fn_rescisao_contratacoes(");
   const fim=sql.indexOf("CREATE OR REPLACE FUNCTION public.fn_rescisao_contrato(",inicio);
   await db.exec(sql.slice(inicio,fim));
   expect((await painel()).contratacoes).toHaveLength(4);
   await db.query("DELETE FROM financeiro_titulos WHERE origem_id=$1",[outra]);
   expect((await painel()).contratacoes.some(c=>c.oferta_id===outra)).toBe(false);
  } finally { await db.exec("ROLLBACK"); }
 });
 it("grava condições distintas por Oferta e não usa vigência de venda como recorrência",async()=>{
  for(const [o,m] of [[oferta,400],[outra,600]] as const) await db.query("SELECT fn_contrato_cliente_salvar($1,$2,$3)",[cliente,JSON.stringify({oferta_id:o,numero:o===oferta?"2026-0010":"2026-0011",inicio:"2025-01-01",vigencia_meses:36,mensalidade:m,taxa_ativacao:1500,aviso_dias:30}),emp]);
  const p=await painel();expect(p.contratacoes.find(c=>c.oferta_id===outra)?.mensalidade).toBe(600);
  await expect(db.query("SELECT fn_contrato_cliente_salvar($1,$2,$3)",[cliente,JSON.stringify({oferta_id:id(12),mensalidade:400}),emp])).rejects.toThrow("não é um contrato recorrente");
 });
 it("isola empresa e cliente nas leituras",async()=>{
  await expect(db.query("SELECT fn_contrato_cliente_ver($1,$2)",[cliente,id(99)])).rejects.toThrow("Sem permissão");
  await expect(db.query("SELECT fn_contrato_cliente_ver($1,$2)",[id(99),emp])).rejects.toThrow("Sem permissão");
 });
 it("vincula link à Oferta selecionada sem duplicar; link público mostra as contratações",async()=>{
  const a=(await db.query<{t:string}>("SELECT fn_rescisao_link_contrato($1,$2,$3) t",[cliente,oferta,emp])).rows[0]!.t;
  const b=(await db.query<{t:string}>("SELECT fn_rescisao_link_contrato($1,$2,$3) t",[cliente,oferta,emp])).rows[0]!.t;expect(a).toBe(b);
  const r=(await db.query<{d:{oferta_id:string;contratacoes:Contratacao[]}}>("SELECT fn_rescisao_publica_ver($1) d",[a])).rows[0]!.d;
  expect(r.oferta_id).toBe(oferta);expect(r.contratacoes).toHaveLength(4);
  await expect(db.query("SELECT fn_rescisao_publica_enviar($1,$2,$3)",[a,JSON.stringify({oferta_id:outra}),"{}"])).rejects.toThrow("Contrato diferente do link");
 });
 it("SQL e cálculo da tela selecionam somente a mensalidade sem baixa da Oferta correta",async()=>{
  const p=await painel(), c=p.contratacoes.find(c=>c.oferta_id===oferta)!;
  const browser=calcularRescisao(c,"2026-12-10",p.titulos);
  const server=(await db.query<{p:{cancelar:string[];novos:unknown[]}}>("SELECT fn_rescisao_plano($1,$2,$3,$4) p",[emp,cliente,oferta,"2026-12-10"])).rows[0]!.p;
  expect(browser.cancelar.map(t=>t.id)).toEqual([id(21)]);expect(server.cancelar).toEqual([id(21)]);expect(server.novos).toEqual(browser.novos);
 });
 it("recusa IDs de produtos e mantém o lote intacto",async()=>{
  await db.exec(`INSERT INTO contratos_rescisoes(id,empresa_id,cliente_id,oferta_id,status,data_solicitacao) VALUES('${id(30)}','${emp}','${cliente}','${oferta}','respondido','2026-12-10')`);
  await expect(db.query("SELECT fn_rescisao_efetivar($1,$2,$3,$4,$5)",[id(30),[id(25)],"[]","{}",emp])).rejects.toThrow("fora do contrato"); expect(await status(25)).toBe("aberto");expect(await status(21)).toBe("aberto");
 });
 it("efetiva somente a recorrência; preserva vendas/pontuais, outra Oferta e baixa parcial; ignora novos adulterados",async()=>{
  await db.query("SELECT fn_rescisao_efetivar($1,$2,$3,$4,$5)",[id(30),[id(21)],JSON.stringify([{valor:999999}]),"{}",emp]);
  expect(await status(21)).toBe("cancelado");for(const n of [22,23,24,25,26]) expect(await status(n)).toBe("aberto");
  const r=await db.query<{valor:string}>("SELECT valor FROM financeiro_titulos WHERE origem_id=$1 AND origem_tipo='manual'",[id(30)]);expect(r.rows.map(t=>Number(t.valor))).toEqual([1500]);
  await expect(db.query("SELECT fn_rescisao_efetivar($1,$2,$3,$4,$5)",[id(30),[],"[]","{}",emp])).rejects.toThrow("já foi efetivada");
 });
 it("impede recriar mensalidade encerrada, mas mantém lançamentos de produto e pagamento parcial",async()=>{
  const insert="INSERT INTO financeiro_titulos(empresa_id,parceiro_id,tipo,status,categoria,vencimento,valor,origem_tipo,origem_id) VALUES($1,$2,'receber','aberto',$3,'2027-04-05',400,'oferta',$4)";
  await expect(db.query(insert,[emp,cliente,"Mensalidade de contrato",oferta])).rejects.toThrow("posterior ao encerramento");
  await db.query(insert,[emp,cliente,"Venda de produtos",oferta]);
  await db.exec(`UPDATE financeiro_titulos SET status='pago',valor_pago=400 WHERE id='${id(26)}'`);expect(await status(26)).toBe("pago");
 });
 it("portal continua permitindo rescindir o outro contrato após a primeira efetivação",async()=>{
  const r=(await db.query<{d:{disponivel:boolean;status:string|null;token?:string}}>("SELECT fn_rescisao_portal_sindico($1,false) d",[cliente])).rows[0]!.d;
  expect(r.disponivel).toBe(true);expect(r.status).toBe(null);
  const a=(await db.query<{d:{token:string}}>("SELECT fn_rescisao_portal_sindico($1,true) d",[cliente])).rows[0]!.d;
  expect(a.token.length).toBe(64);
 });
 it("link de venda é bloqueado e contrato rescindido não gera solicitação nova",async()=>{
  await expect(db.query("SELECT fn_rescisao_link_contrato($1,$2,$3)",[cliente,id(12),emp])).rejects.toThrow("recorrente ativo");
  await expect(db.query("SELECT fn_rescisao_link_contrato($1,$2,$3)",[cliente,oferta,emp])).rejects.toThrow("recorrente ativo");
 });
 it("contrato legado sem Oferta mantém parcelas de produto e não afeta outra recorrência",async()=>{
  const cli=id(50);await db.exec(`INSERT INTO parceiros VALUES('${cli}','${emp}');
    INSERT INTO clientes_contratos(empresa_id,cliente_id,numero,inicio,vigencia_meses,mensalidade,aviso_dias) VALUES('${emp}','${cli}','LEGADO','2025-01-01',36,300,30);
    INSERT INTO financeiro_titulos(empresa_id,parceiro_id,tipo,status,categoria,vencimento,valor,origem_tipo) VALUES
    ('${emp}','${cli}','receber','aberto','Mensalidade','2027-02-05',300,'manual'),
    ('${emp}','${cli}','receber','aberto','Venda de produtos','2027-02-05',800,'manual');`);
  const r=(await db.query<{d:{cancelar:string[];novos:unknown[]}}>("SELECT fn_rescisao_plano($1,$2,NULL,$3) d",[emp,cli,"2026-12-10"])).rows[0]!.d;
  expect(r.cancelar).toHaveLength(1);expect(r.novos).toHaveLength(1);
 });
 it("pedido antigo não assume a última Oferta e aceita vínculo explícito apenas com recorrência",async()=>{
  await db.exec(`INSERT INTO contratos_rescisoes(id,empresa_id,cliente_id,status,data_solicitacao) VALUES('${id(60)}','${emp}','${cliente}','respondido','2026-12-10')`);
  await expect(db.query("SELECT fn_rescisao_vincular_contrato($1,$2,$3)",[id(60),id(12),emp])).rejects.toThrow("recorrente ativo");
  await db.query("SELECT fn_rescisao_vincular_contrato($1,$2,$3)",[id(60),outra,emp]);
  const r=(await db.query<{oferta_id:string}>("SELECT oferta_id FROM contratos_rescisoes WHERE id=$1",[id(60)])).rows[0];expect(r?.oferta_id).toBe(outra);
 });
 it("helpers privados não são executáveis por usuários nem anônimos",async()=>{
  const r=await db.query<{ok:boolean}>("SELECT has_function_privilege('anon','fn_rescisao_contratacoes(uuid,uuid)','EXECUTE') ok");expect(r.rows[0]?.ok).toBe(false);
 });
});
