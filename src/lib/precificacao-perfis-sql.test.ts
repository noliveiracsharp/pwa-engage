import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { describe, it, expect } from "vitest";

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const A = id(1); const B = id(2);
const sql = readFileSync("supabase/sql/conectcon-precificacao-perfis.sql", "utf8");

async function banco(escopo = true) {
  const db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ select null::uuid $$;
    CREATE TABLE empresas(id uuid PRIMARY KEY);
    INSERT INTO empresas VALUES('${A}'),('${B}');
    CREATE FUNCTION app_is_master() RETURNS boolean LANGUAGE sql STABLE AS $$ select current_setting('t.master', true) = 'sim' $$;
    CREATE FUNCTION app_ve_tudo() RETURNS boolean LANGUAGE sql STABLE AS $$ select current_setting('t.gestor', true) = 'sim' $$;
    CREATE FUNCTION app_usuario_empresa_id() RETURNS uuid LANGUAGE sql STABLE AS $$ select nullif(current_setting('t.empresa', true), '')::uuid $$;
    ${escopo ? "CREATE FUNCTION fn_meu_escopo() RETURNS TABLE(gestor boolean) LANGUAGE sql STABLE AS $$ select true $$;" : ""}
    GRANT USAGE ON SCHEMA public, auth TO authenticated, anon;
    GRANT SELECT ON empresas TO authenticated;`);
  if (!escopo) return db;
  await db.exec(sql);
  await db.exec(sql); // reaplicável
  return db;
}
const como = async (db: PGlite, empresa: string, papel: "gestor" | "colaborador" | "master" = "gestor") => {
  await db.exec(`RESET ROLE; SELECT set_config('t.empresa','${empresa}',false), set_config('t.master','${papel === "master" ? "sim" : "nao"}',false),
    set_config('t.gestor','${papel === "gestor" ? "sim" : "nao"}',false); SET ROLE authenticated;`);
};
const lista = async (db: PGlite, empresa: string) =>
  (await db.query<{ nome: string; dados: Record<string, unknown> }>(`select nome, dados from fn_precificacao_perfis('${empresa}')`)).rows;
const salvar = (db: PGlite, empresa: string, nome: string, dados: string) =>
  db.query(`select fn_precificacao_perfil_salvar('${empresa}', $1, $2::jsonb)`, [nome, dados]);

describe("perfis de custo no banco", { timeout: 60_000 }, () => {
  it("salva, lista em ordem alfabética e atualiza pelo nome sem duplicar", async () => {
    const db = await banco();
    await como(db, A);
    await salvar(db, A, "Técnico", '{"salario":"3000"}');
    await salvar(db, A, "analista", '{"salario":"5000"}');
    await salvar(db, A, " Analista ", '{"salario":"5500"}');
    const l = await lista(db, A);
    expect(l.map((m) => m.nome)).toEqual(["Analista", "Técnico"]);
    expect(l[0]!.dados["salario"]).toBe("5500");
  });
  it("recusa nome vazio, nome longo e dados que não são objeto", async () => {
    const db = await banco();
    await como(db, A);
    await expect(salvar(db, A, "  ", "{}")).rejects.toThrow(/nome/);
    await expect(salvar(db, A, "x".repeat(81), "{}")).rejects.toThrow(/nome/);
    await expect(salvar(db, A, "ok", "[]")).rejects.toThrow(/inválidos/);
  });
  it("quem não é gestor não lê nem grava os salários da própria empresa", async () => {
    const db = await banco();
    await como(db, A);
    await salvar(db, A, "Técnico", '{"salario":"3000"}');
    const { rows } = await db.query<{ id: string }>(`select id from precificacao_perfis`);
    await como(db, A, "colaborador");
    expect(await lista(db, A)).toEqual([]);
    await expect(salvar(db, A, "Outro", "{}")).rejects.toThrow(/row-level security/);
    await expect(db.query(`select fn_precificacao_perfil_excluir($1)`, [rows[0]!.id])).rejects.toThrow(/não encontrado/);
  });
  it("gestor de outra empresa não lê, grava nem exclui; o Master pode", async () => {
    const db = await banco();
    await como(db, A);
    await salvar(db, A, "Da A", "{}");
    const { rows } = await db.query<{ id: string }>(`select id from precificacao_perfis`);
    const idA = rows[0]!.id;
    await como(db, B);
    expect(await lista(db, A)).toEqual([]);
    await expect(salvar(db, A, "Invasor", "{}")).rejects.toThrow(/row-level security/);
    await expect(db.query(`select fn_precificacao_perfil_excluir($1)`, [idA])).rejects.toThrow(/não encontrado/);
    await como(db, B, "master");
    expect((await lista(db, A)).map((m) => m.nome)).toEqual(["Da A"]);
    await db.query(`select fn_precificacao_perfil_excluir($1)`, [idA]);
    expect(await lista(db, A)).toEqual([]);
  });
  it("não instala quando o perfil gestor não está no banco (app_ve_tudo liberaria todos)", async () => {
    const db = await banco(false);
    await expect(db.exec(sql)).rejects.toThrow(/conectcon-perfil-gestor/);
    await db.exec("ROLLBACK");
    expect((await db.query(`select to_regclass('public.precificacao_perfis') as t`)).rows).toEqual([{ t: null }]);
  });
  it("quem não está conectado não executa as funções", async () => {
    const db = await banco();
    await db.exec(`SET ROLE anon;`);
    await expect(db.query(`select * from fn_precificacao_perfis('${A}')`)).rejects.toThrow(/permission denied/);
  });
});
