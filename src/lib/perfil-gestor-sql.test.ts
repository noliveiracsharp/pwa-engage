import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const sql = (nome: string) => readFile(new URL(`../../supabase/sql/${nome}`, import.meta.url), "utf8");
/** Executa como o usuário logado (papel authenticated, com RLS). */
async function como<T>(n: number, consulta: string): Promise<T[]> {
  await db.exec(`RESET ROLE; SELECT set_config('test.uid','${id(n)}',false); SET ROLE authenticated;`);
  try { return (await db.query<T>(consulta)).rows; } finally { await db.exec("RESET ROLE;"); }
}
const numeros = async (n: number, consulta: string) => (await como<{ numero: string }>(n, consulta)).map((r) => r.numero).sort();

// Empresa 1: Master 100, Gerente 101 (gestor), Ana 102 e Beto 103 (analistas). Empresa 2: 201.
const ESQUEMA = `
CREATE SCHEMA auth; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE TABLE empresas(id uuid PRIMARY KEY, nome text);
CREATE TABLE perfil(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), descricao text, ordem int4, empresa_id uuid);
CREATE TABLE usuarios(id uuid PRIMARY KEY, nome text, email text, empresa_id uuid, perfil_id uuid);
CREATE TABLE orcamentos(id uuid PRIMARY KEY, empresa_id uuid, usuario_id uuid, criado_por uuid, numero text);
CREATE TABLE orcamento_itens(id uuid PRIMARY KEY, orcamento_id uuid REFERENCES orcamentos(id));
CREATE FUNCTION fin_rpc_empresa(p uuid) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS
  $$ SELECT coalesce(p, (SELECT empresa_id FROM usuarios WHERE id = auth.uid())) $$;
INSERT INTO empresas VALUES ('${id(1)}','A'),('${id(2)}','B');
INSERT INTO perfil(id,descricao,ordem,empresa_id) VALUES ('${id(90)}','Master',0,null),('${id(91)}','Gerente',2,'${id(1)}'),('${id(92)}','Analista',5,'${id(1)}');
INSERT INTO usuarios VALUES ('${id(100)}','M','m@x','${id(1)}','${id(90)}'),('${id(101)}','Gil','g@x','${id(1)}','${id(91)}'),
 ('${id(102)}','Ana','a@x','${id(1)}','${id(92)}'),('${id(103)}','Beto','b@x','${id(1)}','${id(92)}'),('${id(201)}','Outra','o@x','${id(2)}','${id(92)}');
INSERT INTO orcamentos VALUES ('${id(11)}','${id(1)}','${id(102)}',null,'ana'),('${id(12)}','${id(1)}','${id(103)}',null,'beto'),
 ('${id(13)}','${id(1)}','${id(103)}','${id(102)}','criada-por-ana'),('${id(14)}','${id(1)}',null,null,'sem-vendedor');
INSERT INTO orcamento_itens VALUES ('${id(21)}','${id(11)}'),('${id(22)}','${id(12)}'),('${id(24)}','${id(14)}');
GRANT USAGE ON SCHEMA public, auth TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
ALTER TABLE orcamentos ENABLE ROW LEVEL SECURITY; ALTER TABLE orcamento_itens ENABLE ROW LEVEL SECURITY;
CREATE POLICY auth_all ON orcamentos FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY auth_all ON orcamento_itens FOR ALL TO authenticated USING (true) WITH CHECK (true);
`;
const TODAS = ["ana", "beto", "criada-por-ana", "sem-vendedor"];

describe("Perfil gestor nas Ofertas (PostgreSQL)", () => {
  beforeAll(async () => {
    await db.exec(ESQUEMA);
    const script = await sql("conectcon-perfil-gestor.sql");
    await db.exec(script);
    await db.exec(script); // rodar de novo não muda nada
  }, 30000);
  afterAll(() => db.close());

  it("ao instalar, todos os perfis que já existiam são gestores: ninguém perde visão", async () => {
    expect((await db.query<{ n: number }>("SELECT count(*)::int n FROM perfil WHERE NOT is_gestor")).rows[0]?.n).toBe(0);
    expect(await numeros(102, "SELECT numero FROM fn_orcamentos_lista()")).toEqual(TODAS);
    expect(await numeros(102, "SELECT numero FROM orcamentos")).toEqual(TODAS);
  });

  it("perfil novo nasce sem a marcação de gestor", async () => {
    await db.exec(`INSERT INTO perfil(id,descricao,ordem,empresa_id) VALUES ('${id(93)}','Novo',7,'${id(1)}')`);
    expect((await db.query<{ g: boolean }>(`SELECT is_gestor g FROM perfil WHERE id='${id(93)}'`)).rows[0]?.g).toBe(false);
  });

  it("sem a marcação, o analista vê só as Ofertas em que é vendedor ou que criou, por qualquer caminho", async () => {
    await db.exec(`UPDATE perfil SET is_gestor=false WHERE id='${id(92)}'`);
    expect(await numeros(102, "SELECT numero FROM fn_orcamentos_lista()")).toEqual(["ana", "criada-por-ana"]);
    expect(await numeros(102, "SELECT numero FROM orcamentos")).toEqual(["ana", "criada-por-ana"]);
    expect(await numeros(103, "SELECT numero FROM orcamentos")).toEqual(["beto", "criada-por-ana"]);
    expect((await como<{ id: string }>(102, "SELECT id FROM fn_orcamentos_itens()")).map((r) => r.id)).toEqual([id(21)]);
    expect((await como<{ id: string }>(102, "SELECT id FROM orcamento_itens")).map((r) => r.id)).toEqual([id(21)]);
  });

  it("o analista não altera nem apaga a Oferta de um colega", async () => {
    await como(102, `UPDATE orcamentos SET numero='x' WHERE id='${id(12)}'`);
    await como(102, `DELETE FROM orcamentos WHERE id='${id(14)}'`);
    expect((await db.query<{ n: number }>("SELECT count(*)::int n FROM orcamentos WHERE numero IN ('beto','sem-vendedor')")).rows[0]?.n).toBe(2);
  });

  it("gestor e Master continuam vendo todas; outra empresa não vê nenhuma", async () => {
    expect(await numeros(101, "SELECT numero FROM fn_orcamentos_lista()")).toEqual(TODAS);
    expect(await numeros(101, "SELECT numero FROM orcamentos")).toEqual(TODAS);
    expect(await numeros(100, "SELECT numero FROM fn_orcamentos_lista()")).toEqual(TODAS);
    expect(await numeros(201, "SELECT numero FROM fn_orcamentos_lista()")).toEqual([]);
    expect(await como<{ gestor: boolean }>(102, "SELECT gestor FROM fn_meu_escopo()")).toEqual([{ gestor: false }]);
    expect(await como<{ gestor: boolean }>(100, "SELECT gestor FROM fn_meu_escopo()")).toEqual([{ gestor: true }]);
  });

  it("automação do servidor (sem usuário) não é filtrada", async () => {
    await db.exec("RESET ROLE; SELECT set_config('test.uid','',false);");
    expect((await db.query<{ v: boolean }>("SELECT app_ve_tudo() v")).rows[0]?.v).toBe(true);
  });

  it("a lista antiga, rodada sozinha ou depois, mantém a mesma regra", async () => {
    const lista = await sql("conectcon-procedures-listas.sql");
    const trecho = lista.slice(lista.indexOf("-- Escopo por usuário"), lista.indexOf("REVOKE ALL ON FUNCTION public.fn_financeiro_titulos_lista"));
    await db.exec(trecho);
    expect(await numeros(102, "SELECT numero FROM fn_orcamentos_lista()")).toEqual(["ana", "criada-por-ana"]);
    expect(await numeros(101, "SELECT numero FROM fn_orcamentos_lista()")).toEqual(TODAS);
  });
});
