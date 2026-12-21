import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const empresa = "00000000-0000-0000-0000-000000000001";
const titulo = "00000000-0000-0000-0000-000000000002";
const conta = "00000000-0000-0000-0000-000000000003";
const outra = "00000000-0000-0000-0000-000000000004";
describe("taxas Pix exclusivas do serviço", () => {
  beforeAll(async () => {
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE TABLE financeiro_titulos(id uuid PRIMARY KEY, empresa_id uuid, conta_bancaria_id uuid, tipo text);
      CREATE TABLE financeiro_contas_bancarias(id uuid PRIMARY KEY, empresa_id uuid, multa_percentual numeric, juros_mensal_percentual numeric);
      INSERT INTO financeiro_titulos VALUES('${titulo}','${empresa}','${conta}','receber');
      INSERT INTO financeiro_contas_bancarias VALUES('${conta}','${empresa}',2,1);`);
    const sql = readFileSync(new URL("../../supabase/sql/conectcon-cobranca-pix-encargos.sql", import.meta.url), "utf8");
    await db.exec(sql); await db.exec(sql);
  });
  afterAll(async () => { await db.close(); });
  it("funciona sem sessão de usuário e somente para a empresa do título", async () => {
    await db.exec("SET ROLE service_role");
    try {
      const r = await db.query<{ taxas: unknown }>("select cobranca_pix_conta($1,$2) taxas", [titulo, empresa]);
      expect(r.rows[0]?.taxas).toEqual({ multa_percentual: 2, juros_mensal_percentual: 1 });
      const fora = await db.query<{ taxas: unknown }>("select cobranca_pix_conta($1,$2) taxas", [titulo, outra]);
      expect(fora.rows[0]?.taxas).toBeNull();
    } finally { await db.exec("RESET ROLE"); }
  });
  it("não concede a consulta a visitantes ou usuários autenticados", async () => {
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`SET ROLE ${role}`);
      try { await expect(db.query("select cobranca_pix_conta($1,$2)", [titulo, empresa])).rejects.toThrow("permission denied"); }
      finally { await db.exec("RESET ROLE"); }
    }
  });
  it("não usa conta de outra empresa nem retorna contas sem vínculo com o título", async () => {
    await db.exec(`UPDATE financeiro_contas_bancarias SET empresa_id='${outra}' WHERE id='${conta}'`);
    const r = await db.query<{ taxas: unknown }>("select cobranca_pix_conta($1,$2) taxas", [titulo, empresa]);
    expect(r.rows[0]?.taxas).toBeNull();
  });
});