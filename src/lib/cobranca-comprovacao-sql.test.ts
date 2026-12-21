import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
const db = new PGlite();
const empresa = "00000000-0000-0000-0000-000000000001", titulo = "00000000-0000-0000-0000-000000000002", outra = "00000000-0000-0000-0000-000000000003";
const sql = readFileSync(new URL("../../supabase/sql/conectcon-cobranca-comprovacao.sql", import.meta.url), "utf8");
describe("histórico financeiro protegido", () => {
  beforeAll(async () => {
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated;
      CREATE FUNCTION fin_rpc_empresa(uuid) RETURNS uuid LANGUAGE sql AS 'SELECT $1';
      CREATE FUNCTION cond_financeiro_permissao(text,text) RETURNS boolean LANGUAGE sql AS 'SELECT true';
      CREATE TABLE financeiro_titulos(id uuid,empresa_id uuid,tipo text);
      CREATE TABLE cobranca_envios(id uuid,titulo_id uuid,empresa_id uuid,canal text,destino text,status text,erro text,enviado_em timestamptz,aberto_em timestamptz,aberturas int,origem text);
      CREATE TABLE cobranca_leituras(envio_id uuid,empresa_id uuid,documento text,lido_em timestamptz);
      CREATE TABLE notas_fiscais(id uuid,titulo_id uuid,empresa_id uuid,tipo text,numero text,status text,created_at timestamptz,emitida_em timestamptz);
      INSERT INTO financeiro_titulos VALUES('${titulo}','${empresa}','receber');
      INSERT INTO cobranca_envios VALUES('${titulo}','${titulo}','${empresa}','email','financeiro@exemplo.com','enviado',null,now()-interval '10 days',null,0,'manual');
      INSERT INTO cobranca_leituras VALUES('${titulo}','${empresa}','boleto',now()-interval '9 days'),('${titulo}','${outra}','nota',now());
      INSERT INTO notas_fiscais VALUES('${titulo}','${titulo}','${empresa}','nfse','589','autorizada',now()-interval '5 days',now()-interval '4 days');`);
    await db.exec(sql); await db.exec(sql);
  });
  afterAll(async () => { await db.close(); });
  it("retorna o destino e apenas acessos da empresa correta sem reescrever datas", async () => {
    const r = await db.query<{ d: { envios: { destino: string }[]; leituras: { documento: string }[]; notas: { numero: string }[] } }>("select fn_cobranca_comprovacao($1,$2) d", [empresa, titulo]);
    expect(r.rows[0]?.d.envios[0]?.destino).toBe("financeiro@exemplo.com");
    expect(r.rows[0]?.d.leituras.map(l => l.documento)).toEqual(["boleto"]);
    expect(r.rows[0]?.d.notas[0]?.numero).toBe("589");
  });
  it("rejeita título de outra empresa e visitante", async () => {
    await expect(db.query("select fn_cobranca_comprovacao($1,$2)", [outra,titulo])).rejects.toThrow("não autorizados");
    await db.exec("SET ROLE anon");
    try { await expect(db.query("select fn_cobranca_comprovacao($1,$2)", [empresa,titulo])).rejects.toThrow("permission denied"); }
    finally { await db.exec("RESET ROLE"); }
  });
  it("selo reconhece evento ligado e alerta autorização posterior", async () => {
    const r = await db.query<{ d: { lido: boolean; nota_posterior: boolean }[] }>("select fn_cobranca_ultimos_envios($1) d", [empresa]);
    expect(r.rows[0]?.d[0]?.lido).toBe(true);
    expect(r.rows[0]?.d[0]?.nota_posterior).toBe(true);
  });
  it("só tentativas falhas não comprovam envio anterior à nota", async () => {
    await db.exec("UPDATE cobranca_envios SET status='falhou'");
    try {
      const r = await db.query<{ d: { nota_posterior: boolean }[] }>("select fn_cobranca_ultimos_envios($1) d", [empresa]);
      expect(r.rows[0]?.d[0]?.nota_posterior).toBe(false);
    } finally { await db.exec("UPDATE cobranca_envios SET status='enviado'"); }
  });
  it("sem permissão fiscal esconde notas, mas preserva histórico financeiro", async () => {
    await db.exec("CREATE OR REPLACE FUNCTION cond_financeiro_permissao(text,text) RETURNS boolean LANGUAGE sql AS $$SELECT $2<>'/notas_fiscais'$$");
    const r = await db.query<{ d: { notas: unknown[]; envios: unknown[] } }>("select fn_cobranca_comprovacao($1,$2) d", [empresa,titulo]);
    expect(r.rows[0]?.d.notas).toEqual([]); expect(r.rows[0]?.d.envios).toHaveLength(1);
    await db.exec("CREATE OR REPLACE FUNCTION cond_financeiro_permissao(text,text) RETURNS boolean LANGUAGE sql AS $$SELECT false$$");
    await expect(db.query("select fn_cobranca_comprovacao($1,$2)", [empresa,titulo])).rejects.toThrow("não autorizados");
  });
});