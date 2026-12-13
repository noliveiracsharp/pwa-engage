import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12,"0")}`;
const cond = id(1), owner = id(2), proxy = id(3), manager = id(4), stranger = id(5), unit = id(6), ownUnit = id(7), assembly = id(8), pauta = id(9), yes = id(10), no = id(11), perfil = id(12);
async function login(u: string, gestao = false) { await db.query("SELECT set_config('test.uid',$1,false),set_config('test.gestor',$2,false),set_config('test.email','',false)",[u,String(gestao)]); }
async function scalar(sql: string, args: unknown[] = []) { return (await db.query<{ value: unknown }>(sql,args)).rows[0]?.value; }
async function request(u: string, a = assembly) {
 const path = `${a}/${u}/teste.pdf`;
 await db.query("INSERT INTO storage.objects VALUES('assembleias-procuracoes',$1)",[path]);
 return scalar("SELECT cond_procuracao_solicitar($1,$2,$3,'',null,$4) AS value",[a,u,proxy,path]);
}
describe("Procurações híbridas e integridade de assembleias no PostgreSQL", () => {
 beforeAll(async () => {
  await db.exec(await readFile(new URL("../test/fixtures/assembleias-schema.sql",import.meta.url),"utf8"));
  const script = await readFile(new URL("../../supabase/sql/atendeai-assembleias-correcoes-e-procuracoes.sql",import.meta.url),"utf8");
  await db.exec(script); await db.exec(script);
  await db.query("INSERT INTO empresas VALUES($1)",[cond]);
  for (const [u,n] of [[owner,"Maria"],[proxy,"João"],[manager,"Síndico"],[stranger,"Outro"]]) await db.query("INSERT INTO usuarios(id,nome,perfil_id) VALUES($1,$2,$3)",[u,n,perfil]);
  const f=id(13); await db.query("INSERT INTO funcoes VALUES($1,'/condominios/assembleias')",[f]); await db.query("INSERT INTO menu VALUES($1,$2,true,true,true)",[perfil,f]);
  for (const [u,n] of [[unit,"101"],[ownUnit,"202"]]) await db.query("INSERT INTO cond_unidades(id,condominio_id,numero,fracao_ideal) VALUES($1,$2,$3,0.1)",[u,cond,n]);
  for (const [u,person] of [[unit,owner],[ownUnit,proxy]]) await db.query("INSERT INTO cond_unidades_vinculos(cond_unidade_id,usuario_id,papel) VALUES($1,$2,'proprietario')",[u,person]);
  await db.query("INSERT INTO cond_assembleias(id,condominio_id,titulo,status,formato) VALUES($1,$2,'AGE','em_andamento','mista')",[assembly,cond]);
  await db.query("INSERT INTO cond_assembleia_pautas(id,assembleia_id,titulo,status) VALUES($1,$2,'Pauta','em_votacao')",[pauta,assembly]);
  for (const [o,n,t] of [[yes,"Sim","sim"],[no,"Não","nao"]]) await db.query("INSERT INTO cond_assembleia_opcoes_voto(id,pauta_id,descricao,tipo) VALUES($1,$2,$3,$4)",[o,pauta,n,t]);
 },30000);
 afterAll(async () => db.close());
 let proc: unknown;
 it("morador não vira mesa por pertencer ao condomínio", async () => { await login(owner); expect(await scalar("SELECT cond_assembleia_eh_gestor($1) AS value",[assembly])).toBe(false); });
 it("titular solicita e pendente não concede representação", async () => {
  await login(owner); proc=await request(unit); expect(proc).toBeTruthy();
  await login(proxy); expect(await scalar("SELECT count(*)::int AS value FROM cond_assembleia_unidades_do_usuario($1)",[assembly])).toBe(1);
 });
 it("impede pedido duplicado e aprovação pelo próprio morador", async () => {
  await login(owner); await expect(request(unit)).rejects.toThrow(/já tem procuração/);
  await expect(db.query("SELECT cond_procuracao_decidir($1,'aprovar')",[proc])).rejects.toThrow(/Sem permissão/);
 });
 it("mesa aprova e procurador passa a representar própria unidade e outorgante", async () => {
  await login(manager,true); await db.query("SELECT cond_procuracao_decidir($1,'aprovar',null,true,false)",[proc]);
  await login(proxy); expect(await scalar("SELECT count(*)::int AS value FROM cond_assembleia_unidades_do_usuario($1)",[assembly])).toBe(2);
  expect(await scalar("SELECT cond_assembleia_checkin($1) AS value",[assembly])).toBe(2);
  expect(await scalar("SELECT cond_assembleia_checkin($1) AS value",[assembly])).toBe(0);
 });
 it("titular continua vendo assembleia para acompanhar e revogar, sem voto delegado", async () => {
  await login(owner); const data=await scalar("SELECT cond_assembleias_minhas($1) AS value",[cond]) as { unidades: { id: string; delegada: boolean; direito_voto: boolean }[] }[];
  expect(data).toHaveLength(1); expect(data[0]?.unidades[0]?.delegada).toBe(true); expect(data[0]?.unidades[0]?.direito_voto).toBe(false);
 });
 it("aprovação não permite voto simultâneo do titular", async () => { await login(owner); await expect(db.query("SELECT cond_assembleia_votar($1,$2,$3)",[pauta,yes,unit])).rejects.toThrow(/não representa/); });
 it("procurador vota separadamente e guarda representação sem duplicar", async () => {
  await login(proxy); await db.query("SELECT cond_assembleia_votar($1,$2,$3)",[pauta,yes,unit]);
  await db.query("SELECT cond_assembleia_votar($1,$2,$3)",[pauta,no,ownUnit]);
  expect(await scalar("SELECT count(*)::int AS value FROM cond_assembleia_votos WHERE pauta_id=$1",[pauta])).toBe(2);
  expect(await scalar("SELECT procuracao_id AS value FROM cond_assembleia_votos WHERE unidade_id=$1",[unit])).toBe(proc);
  await expect(db.query("SELECT cond_assembleia_votar($1,$2,$3)",[pauta,no,unit])).rejects.toThrow(/já votou/);
 });
 it("não permite apagar opção/pauta/assembleia/presença com votos", async () => {
  await expect(db.query("DELETE FROM cond_assembleia_opcoes_voto WHERE id=$1",[yes])).rejects.toThrow(/preserve os votos/);
  await expect(db.query("DELETE FROM cond_assembleia_pautas WHERE id=$1",[pauta])).rejects.toThrow(/preserve os votos/);
  await expect(db.query("DELETE FROM cond_assembleias WHERE id=$1",[assembly])).rejects.toThrow(/preserve os votos/);
  await expect(db.query("DELETE FROM cond_assembleia_presencas WHERE unidade_id=$1",[unit])).rejects.toThrow(/preserve os votos/);
 });
 it("revogar preserva votos e bloqueia representação mesmo com presença antiga", async () => {
  await login(owner); await db.query("SELECT cond_procuracao_decidir($1,'revogar','Titular compareceu')",[proc]);
  expect(await scalar("SELECT count(*)::int AS value FROM cond_assembleia_votos")).toBe(2);
  await login(proxy); expect(await scalar("SELECT count(*)::int AS value FROM cond_assembleia_unidades_do_usuario($1)",[assembly])).toBe(1);
 });
 it("morador assina debate com nome e unidade e não pode moderar", async () => {
  await login(owner); await db.query("SELECT cond_assembleia_debate_enviar($1,'Mensagem morador')",[pauta]);
  expect(await scalar("SELECT autor_nome AS value FROM cond_assembleia_mensagens WHERE texto='Mensagem morador'")).toBe("Maria");
  expect(await scalar("SELECT oficial AS value FROM cond_assembleia_mensagens WHERE texto='Mensagem morador'")).toBe(false);
  const msg=await scalar("SELECT id AS value FROM cond_assembleia_mensagens LIMIT 1");
  await expect(db.query("SELECT cond_assembleia_debate_moderar($1,'fixar')",[msg])).rejects.toThrow(/Somente a gestão/);
 });
 it("documento privado não pode ser visto ou enviado por terceiro", async () => {
  await login(stranger); expect(await scalar("SELECT cond_procuracao_arquivo($1) AS value",[`${assembly}/${unit}/teste.pdf`])).toBe(false);
  expect(await scalar("SELECT cond_procuracao_arquivo($1,true) AS value",[`${assembly}/${unit}/teste.pdf`])).toBe(false);
  await expect(db.query("SELECT cond_procuracoes_listar($1,true)",[assembly])).rejects.toThrow(/Sem acesso/);
 });
 it("idioma só altera o próprio cadastro e valida opções", async () => {
  await login(owner); await db.query("SELECT meu_idioma_salvar('en-US')");
  expect(await scalar("SELECT idioma AS value FROM usuarios WHERE id=$1",[owner])).toBe("en-US");
  expect(await scalar("SELECT idioma AS value FROM usuarios WHERE id=$1",[proxy])).toBe(null);
  await expect(db.query("SELECT meu_idioma_salvar('xx')")).rejects.toThrow(/inválido/);
 });
 it("limite é conferido na aprovação, não apenas na tela", async () => {
  const a=id(20), u=id(21); await db.query("INSERT INTO cond_assembleias(id,condominio_id,titulo,status,formato,limite_procuracoes) VALUES($1,$2,'Limite','em_andamento','mista',1)",[a,cond]);
  await db.query("INSERT INTO cond_unidades(id,condominio_id,numero) VALUES($1,$2,'303')",[u,cond]);
  await login(manager,true); const first=await request(unit,a), second=await request(u,a);
  await db.query("SELECT cond_procuracao_decidir($1,'aprovar')",[first]);
  await expect(db.query("SELECT cond_procuracao_decidir($1,'aprovar')",[second])).rejects.toThrow(/Limite/);
 });
 it("procuração sem conferência de adimplência é ouvinte", async () => {
  const a=id(20); await login(proxy); await db.query("SELECT cond_assembleia_checkin($1)",[a]);
  expect(await scalar("SELECT direito_voto AS value FROM cond_assembleia_presencas WHERE assembleia_id=$1 AND unidade_id=$2",[a,unit])).toBe(false);
 });
 it("múltipla escolha forma uma cédula por unidade e encadeia hashes", async () => {
  const pa=id(23), y=id(24), n=id(25); await db.query("INSERT INTO cond_assembleia_pautas(id,assembleia_id,titulo,status,multipla_escolha,max_escolhas) VALUES($1,$2,'Eleição','em_votacao',true,2)",[pa,assembly]);
  for (const o of [y,n]) await db.query("INSERT INTO cond_assembleia_opcoes_voto(id,pauta_id,descricao,tipo) VALUES($1,$2,'Opção','outro')",[o,pa]);
  await login(proxy); await db.query("SELECT cond_assembleia_votar_multiplo($1,$2::uuid[],$3)",[pa,[y,n],ownUnit]);
  const rows=(await db.query<{ hash_anterior: string | null; hash_auditoria: string }>("SELECT hash_anterior,hash_auditoria FROM cond_assembleia_votos WHERE pauta_id=$1 ORDER BY created_at",[pa])).rows;
  expect(rows).toHaveLength(2); expect(rows[1]?.hash_anterior).toBe(rows[0]?.hash_auditoria);
  await expect(db.query("SELECT cond_assembleia_votar_multiplo($1,$2::uuid[],$3)",[pa,[y],ownUnit])).rejects.toThrow(/já votou/);
 });
 it("representação tardia aceita solicitação em sessão, não em assembleia encerrada", async () => {
  await login(manager,true); await expect(db.query("SELECT cond_procuracao_solicitar($1,$2,$3,'',null,'none')",[assembly,ownUnit,proxy])).rejects.toThrow(/já votou/);
  const a=id(30); await db.query("INSERT INTO cond_assembleias(id,condominio_id,titulo,status) VALUES($1,$2,'Encerrada','finalizada')",[a,cond]);
  await expect(request(unit,a)).rejects.toThrow(/indisponível/);
 });
 it("procuração externa funciona pela mesa sem criar conta", async () => {
  const a=id(31), path=`${a}/${unit}/externo.pdf`; await db.query("INSERT INTO cond_assembleias(id,condominio_id,titulo,status,formato) VALUES($1,$2,'Externo','em_andamento','mista')",[a,cond]);
  await db.query("INSERT INTO storage.objects VALUES('assembleias-procuracoes',$1)",[path]); await login(owner);
  const p=await scalar("SELECT cond_procuracao_solicitar($1,$2,null,'Representante externo','1234',$3) AS value",[a,unit,path]);
  await login(manager,true); await db.query("SELECT cond_procuracao_decidir($1,'aprovar',null,true,true)",[p]);
  expect(await scalar("SELECT usuario_id AS value FROM cond_assembleia_presencas WHERE assembleia_id=$1",[a])).toBe(null);
 });
 it("procurador não alcança unidades de outro condomínio", async () => {
  const c=id(40),u=id(41); await db.query("INSERT INTO empresas VALUES($1)",[c]); await db.query("INSERT INTO cond_unidades(id,condominio_id,numero) VALUES($1,$2,'999')",[u,c]); await login(manager,true);
  await expect(db.query("SELECT cond_procuracao_solicitar($1,$2,$3,'',null,'none')",[assembly,u,proxy])).rejects.toThrow(/Unidade inválida/);
 });
 it("consulta de contexto é exclusiva do Master e sem fallback direto", async () => {
  await login(owner); await expect(db.query("SELECT fn_master_empresa_contexto($1)",[cond])).rejects.toThrow(/Somente Master/);
  await db.query("SELECT set_config('test.master','true',false)");
  expect(await scalar("SELECT fn_master_empresa_contexto($1)->>'id' AS value",[cond])).toBe(cond);
  await db.query("SELECT set_config('test.master','false',false)");
 });
 it("RLS barra escrita direta do morador e permite leitura da mesa", async () => {
  await login(owner);
  await db.exec("SET ROLE authenticated");
  try {
    expect(await scalar("SELECT count(*)::int AS value FROM cond_assembleias")).toBe(0);
    await expect(db.query("INSERT INTO cond_assembleias(condominio_id,titulo) VALUES($1,'Intrusão')",[cond])).rejects.toThrow(/row-level security/);
    const minhas=await scalar("SELECT cond_procuracoes_listar($1,false) AS value",[assembly]); expect(Array.isArray(minhas)).toBe(true);
  } finally { await db.exec("RESET ROLE"); }
  await login(manager,true); await db.exec("SET ROLE authenticated");
  try { expect(Number(await scalar("SELECT count(*)::int AS value FROM cond_assembleias"))).toBeGreaterThan(0); }
  finally { await db.exec("RESET ROLE"); }
 });
 it("presença nunca mistura unidade e assembleia de condomínios diferentes", async () => {
  await login(manager,true); await expect(db.query("INSERT INTO cond_assembleia_presencas(assembleia_id,unidade_id) VALUES($1,$2)",[assembly,id(41)])).rejects.toThrow(/fora do condomínio/);
 });
 it("finalização é atômica e restrita à mesa", async () => {
  await login(owner); await expect(db.query("SELECT cond_assembleia_finalizar($1)",[assembly])).rejects.toThrow(/Sem permissão/);
  await login(manager,true); await db.query("SELECT cond_assembleia_finalizar($1)",[assembly]);
  expect(await scalar("SELECT status AS value FROM cond_assembleias WHERE id=$1",[assembly])).toBe("finalizada");
  expect(await scalar("SELECT status AS value FROM cond_assembleia_pautas WHERE id=$1",[pauta])).toBe("encerrada");
 });
});
