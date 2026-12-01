import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
const emp = "00000000-0000-0000-0000-000000000001";
const outro = "00000000-0000-0000-0000-000000000002";
const cliente = "00000000-0000-0000-0000-000000000003";
const titulo = "00000000-0000-0000-0000-000000000004";
const db = new PGlite();
let numero = 10;
const pedido = () => `00000000-0000-0000-0000-${String(numero++).padStart(12,"0")}`;
async function assumir(canal: string, id = pedido(), t = titulo) {
  const r = await db.query<{r: {assumido: boolean; envio: {id: string; token: string; status: string}}}>("SELECT cobranca_envio_manual_assumir($1,$2,$3) r",[t,canal,id]);
  const row = r.rows[0];
  if (!row) throw new Error("Sem resultado");
  return row.r;
}
describe("envio direto de cobrança", () => {
  beforeAll(async () => {
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA auth; CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${emp}'::uuid $$;
      CREATE FUNCTION fin_rpc_empresa(p uuid) RETURNS uuid LANGUAGE sql AS $$ SELECT CASE WHEN p='${emp}'::uuid THEN p END $$;
      CREATE FUNCTION cond_financeiro_permissao(a text,p text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
      CREATE TABLE financeiro_titulos(id uuid PRIMARY KEY,empresa_id uuid,parceiro_id uuid,tipo text,status text,pago_em timestamptz,descricao text,valor numeric,linha_digitavel text,pix_copia_cola text,cobranca_enviada_em timestamptz);
      CREATE TABLE parceiros(id uuid PRIMARY KEY,email text,whatsapp text);
      CREATE TABLE empresas(id uuid PRIMARY KEY,nome text);
      CREATE TABLE cobranca_regua(empresa_id uuid PRIMARY KEY);
      CREATE TABLE empresas_instancias(id uuid PRIMARY KEY,empresa_id uuid,instance_id text,token text);
      CREATE TABLE cobranca_envios(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),empresa_id uuid,titulo_id uuid,etapa_dias int,canal text,destino text,status text DEFAULT 'enviado' CHECK(status IN('enviado','falhou','aberto')),erro text,token uuid DEFAULT gen_random_uuid(),enviado_em timestamptz DEFAULT now(),aberto_em timestamptz,aberturas int DEFAULT 0,UNIQUE(titulo_id,etapa_dias,canal));
      CREATE TABLE cobranca_leituras(envio_id uuid,empresa_id uuid,documento text,lido_em timestamptz);
      INSERT INTO parceiros VALUES('${cliente}','cliente@example.test','11999998888');
      INSERT INTO empresas VALUES('${emp}','Empresa');
      INSERT INTO financeiro_titulos(id,empresa_id,parceiro_id,tipo,status,descricao,valor,linha_digitavel) VALUES('${titulo}','${emp}','${cliente}','receber','aberto','teste',2.80,'123'),('${outro}','${outro}','${cliente}','receber','aberto','secreto',100,'123');
      GRANT USAGE ON SCHEMA auth TO authenticated;`);
    const sql=await readFile(new URL("../../supabase/sql/conectcon-cobranca-envio-direto.sql",import.meta.url),"utf8");
    await db.exec(sql); await db.exec(sql);
  },30_000);
  afterAll(async()=>db.close());
  it("não expõe título de outra empresa",async()=>{
    await expect(assumir("email",pedido(),outro)).rejects.toThrow("Sem permissão");
  });
  it("perfil sem alteração não pode enviar",async()=>{
    await db.exec("CREATE OR REPLACE FUNCTION cond_financeiro_permissao(a text,p text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$");
    await expect(assumir("email")).rejects.toThrow("Sem permissão");
    await db.exec("CREATE OR REPLACE FUNCTION cond_financeiro_permissao(a text,p text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$");
  });
  it("não cobra título pago",async()=>{
    await db.exec(`UPDATE financeiro_titulos SET status='pago' WHERE id='${titulo}'`);
    await expect(assumir("email")).rejects.toThrow("Título pago");
    await db.exec(`UPDATE financeiro_titulos SET status='aberto' WHERE id='${titulo}'`);
  });
  it("pedido repetido não dispara novamente e não marca título como enviado",async()=>{
    const id=pedido(); const first=await assumir("email",id); const second=await assumir("email",id);
    expect(first.assumido).toBe(true); expect(second.assumido).toBe(false); expect(second.envio.id).toBe(first.envio.id);
    const r=await db.query<{cobranca_enviada_em: string|null}>(`SELECT cobranca_enviada_em FROM financeiro_titulos WHERE id='${titulo}'`);
    expect(r.rows[0]?.cobranca_enviada_em).toBeNull();
  });
  it("pendente bloqueia segundo pedido no mesmo canal",async()=>{
    await expect(assumir("email")).rejects.toThrow("Já existe envio");
  });
  it("envio manual não consome etapa automática",async()=>{
    await db.exec(`INSERT INTO cobranca_envios(empresa_id,titulo_id,etapa_dias,canal) VALUES('${emp}','${titulo}',0,'email')`);
    await expect(db.exec(`INSERT INTO cobranca_envios(empresa_id,titulo_id,etapa_dias,canal) VALUES('${emp}','${titulo}',0,'email')`)).rejects.toThrow();
  });
  it("normaliza telefone e atualiza título apenas após confirmação",async()=>{
    const c=await assumir("whatsapp");
    const r=await db.query<{destino:string}>("SELECT destino FROM cobranca_envios WHERE token=$1",[c.envio.token]);
    expect(r.rows[0]?.destino).toBe("5511999998888");
    await db.query("SELECT cobranca_envio_manual_finalizar($1,'enviado','zapi-123',null)",[c.envio.token]);
    const t=await db.query<{cobranca_enviada_em:string|null}>(`SELECT cobranca_enviada_em FROM financeiro_titulos WHERE id='${titulo}'`);
    expect(t.rows[0]?.cobranca_enviada_em).not.toBeNull();
    expect(t.rows[0]?.cobranca_enviada_em).toBeDefined();
  });
  it("auditoria separa canais e origem com escopo empresarial",async()=>{
    const r=await db.query<{r:{envios:{canal:string;origem:string}[]}}>("SELECT fn_cobranca_auditoria($1) r",[emp]);
    expect(r.rows[0]?.r.envios.filter(e=>e.origem==='manual').map(e=>e.canal).sort()).toEqual(['email','whatsapp']);
    await expect(db.query("SELECT fn_cobranca_auditoria($1)",[outro])).rejects.toThrow("Empresa não autorizada");
  });
  it("contexto com credenciais e confirmação não são acessíveis ao navegador",async()=>{
    await db.exec("SET ROLE authenticated");
    await expect(db.query("SELECT cobranca_envio_manual_contexto($1)",[emp])).rejects.toThrow("permission denied");
    await expect(db.query("SELECT cobranca_envio_manual_finalizar($1,'enviado',null,null)",[emp])).rejects.toThrow("permission denied");
    await db.exec("RESET ROLE");
  });
});
