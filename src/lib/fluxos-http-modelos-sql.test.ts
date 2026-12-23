import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { describe, it, expect } from "vitest";

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const A = id(1); const B = id(2);
const sql = readFileSync("supabase/sql/conectcon-fluxos-http-modelos.sql", "utf8");

async function banco() {
  const db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ select null::uuid $$;
    CREATE TABLE empresas(id uuid PRIMARY KEY);
    INSERT INTO empresas VALUES('${A}'),('${B}');
    CREATE FUNCTION app_is_master() RETURNS boolean LANGUAGE sql STABLE AS $$ select current_setting('t.master', true) = 'sim' $$;
    CREATE FUNCTION app_usuario_empresa_id() RETURNS uuid LANGUAGE sql STABLE AS $$ select nullif(current_setting('t.empresa', true), '')::uuid $$;
    GRANT USAGE ON SCHEMA public, auth TO authenticated, anon;
    GRANT SELECT ON empresas TO authenticated;`);
  await db.exec(sql);
  await db.exec(sql); // reaplicável
  return db;
}
const como = async (db: PGlite, empresa: string, master = false) => {
  await db.exec(`RESET ROLE; SELECT set_config('t.empresa','${empresa}',false), set_config('t.master','${master ? "sim" : "nao"}',false); SET ROLE authenticated;`);
};
const lista = async (db: PGlite, empresa: string) =>
  (await db.query<{ nome: string; padrao: boolean; dados: Record<string, unknown> }>(`select nome, padrao, dados from fn_fluxos_http_modelos('${empresa}')`)).rows;
const salvar = (db: PGlite, empresa: string, nome: string, dados: string, padrao = "null") =>
  db.query(`select fn_fluxo_http_modelo_salvar('${empresa}', $1, $2::jsonb, ${padrao})`, [nome, dados]);

describe("modelos de requisição HTTP no banco", { timeout: 60_000 }, () => {
  it("salva, lista em ordem alfabética e atualiza pelo nome sem duplicar", async () => {
    const db = await banco();
    await como(db, A);
    await salvar(db, A, "Zeta", '{"url":"https://z.com"}');
    await salvar(db, A, "consulta", '{"url":"https://a.com"}');
    await salvar(db, A, " Consulta ", '{"url":"https://novo.com"}');
    const l = await lista(db, A);
    expect(l.map((m) => m.nome)).toEqual(["Consulta", "Zeta"]);
    expect(l[0]!.dados["url"]).toBe("https://novo.com");
  });
  it("mantém um único modelo padrão por empresa e preserva o padrão ao atualizar", async () => {
    const db = await banco();
    await como(db, A);
    await salvar(db, A, "A", "{}", "true");
    await salvar(db, A, "B", "{}", "true");
    expect((await lista(db, A)).filter((m) => m.padrao).map((m) => m.nome)).toEqual(["B"]);
    await salvar(db, A, "B", '{"url":"https://b.com"}');
    expect((await lista(db, A)).find((m) => m.nome === "B")!.padrao).toBe(true);
    const { rows } = await db.query<{ id: string }>(`select id from fluxos_http_modelos where nome = 'A'`);
    await db.query(`select fn_fluxo_http_modelo_padrao($1, true)`, [rows[0]!.id]);
    expect((await lista(db, A)).filter((m) => m.padrao).map((m) => m.nome)).toEqual(["A"]);
    await db.query(`select fn_fluxo_http_modelo_padrao($1, false)`, [rows[0]!.id]);
    expect((await lista(db, A)).some((m) => m.padrao)).toBe(false);
  });
  it("recusa nome vazio, nome longo e dados que não são objeto", async () => {
    const db = await banco();
    await como(db, A);
    await expect(salvar(db, A, "  ", "{}")).rejects.toThrow(/nome/);
    await expect(salvar(db, A, "x".repeat(81), "{}")).rejects.toThrow(/nome/);
    await expect(salvar(db, A, "ok", "[]")).rejects.toThrow(/inválidos/);
  });
  it("uma empresa não lê, grava nem exclui modelos de outra; o Master pode", async () => {
    const db = await banco();
    await como(db, A);
    await salvar(db, A, "Da A", "{}");
    const { rows } = await db.query<{ id: string }>(`select id from fluxos_http_modelos`);
    const idA = rows[0]!.id;
    await como(db, B);
    expect(await lista(db, A)).toEqual([]);
    await expect(salvar(db, A, "Invasor", "{}")).rejects.toThrow(/row-level security/);
    await expect(db.query(`select fn_fluxo_http_modelo_excluir($1)`, [idA])).rejects.toThrow(/não encontrado/);
    await expect(db.query(`select fn_fluxo_http_modelo_padrao($1, true)`, [idA])).rejects.toThrow(/não encontrado/);
    await como(db, B, true);
    expect((await lista(db, A)).map((m) => m.nome)).toEqual(["Da A"]);
    await db.query(`select fn_fluxo_http_modelo_excluir($1)`, [idA]);
    expect(await lista(db, A)).toEqual([]);
  });
  it("quem não está conectado não executa as funções", async () => {
    const db = await banco();
    await db.exec(`SET ROLE anon;`);
    await expect(db.query(`select * from fn_fluxos_http_modelos('${A}')`)).rejects.toThrow(/permission denied/);
  });
});
