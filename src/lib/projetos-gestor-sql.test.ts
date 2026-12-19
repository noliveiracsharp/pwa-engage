import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, it, expect } from "vitest";

const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
/** Executa como o usuário (role authenticated, com RLS). */
async function como<T>(u: number, q: string) {
  await db.exec(`RESET ROLE; SELECT set_config('test.uid','${id(u)}',false); SET ROLE authenticated;`);
  try { return (await db.query<T>(q)).rows; } finally { await db.exec("RESET ROLE"); }
}
const ids = async (u: number, q: string) => (await como<{ id: string }>(u, q)).map((r) => r.id).sort();
const lista = (u: number, empresa = 1) => ids(u, `SELECT id FROM fn_projetos_tarefas_lista(true, 15, NULL, '${id(empresa)}')`);
const script = readFileSync("supabase/sql/conectcon-perfil-gestor-projetos.sql", "utf8");

// Usuários: 100 Ana (analista), 101 Beto (analista), 102 Gestora, 103 Master, 104 outra empresa.
describe("Projetos e Tarefas: escopo do perfil gestor no PostgreSQL", () => {
  beforeAll(async () => {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT nullif(current_setting('test.uid',true),'')::uuid$$;
      CREATE TABLE empresas(id uuid PRIMARY KEY, nome text);
      CREATE TABLE usuarios(id uuid PRIMARY KEY, empresa_id uuid, nome text);
      INSERT INTO usuarios VALUES ('${id(100)}','${id(1)}','Ana'),('${id(101)}','${id(1)}','Beto'),('${id(102)}','${id(1)}','Gestora'),('${id(103)}','${id(1)}','Master'),('${id(104)}','${id(2)}','Outra');
      CREATE FUNCTION app_meu_usuario_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT auth.uid()$$;
      CREATE FUNCTION app_is_master() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT auth.uid()='${id(103)}'::uuid$$;
      CREATE FUNCTION app_ve_tudo() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT auth.uid() IS NULL OR auth.uid() IN ('${id(102)}'::uuid,'${id(103)}'::uuid)$$;
      CREATE FUNCTION app_usuario_empresa_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT empresa_id FROM usuarios WHERE id=auth.uid()$$;
      CREATE FUNCTION fin_rpc_empresa(p uuid) RETURNS uuid LANGUAGE sql STABLE AS $$SELECT CASE WHEN app_is_master() THEN coalesce(p, app_usuario_empresa_id()) ELSE app_usuario_empresa_id() END$$;
      CREATE TABLE projetos_status(id uuid PRIMARY KEY, tipo text);
      CREATE TABLE projetos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, nome text, gestor_id uuid, token_compartilhamento uuid);
      CREATE TABLE projetos_tarefas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, projeto_id uuid REFERENCES projetos(id) ON DELETE CASCADE,
        nome text, usuario_id uuid, status_id uuid, status_alterado_em timestamptz, ordem int);
      CREATE TABLE projetos_atividades(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, tarefa_id uuid REFERENCES projetos_tarefas(id) ON DELETE CASCADE,
        nome text, responsaveis uuid[] NOT NULL DEFAULT '{}');
      CREATE TABLE projetos_tarefas_checklists(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), projetos_tarefas_id uuid, atividade_id uuid, descricao text);
      CREATE TABLE projetos_tarefas_comentarios(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tarefa_id uuid, texto text);
      CREATE TABLE projetos_atividades_dependencias(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), atividade_id uuid, depende_de_id uuid);
      INSERT INTO projetos(id,empresa_id,nome,gestor_id,token_compartilhamento) VALUES
        ('${id(301)}','${id(1)}','Implantação A',NULL,'${id(901)}'),
        ('${id(302)}','${id(1)}','Projeto do Beto','${id(101)}',NULL),
        ('${id(303)}','${id(1)}','Sem ninguém',NULL,NULL),
        ('${id(304)}','${id(2)}','Outra empresa',NULL,NULL);
      INSERT INTO projetos_tarefas(id,empresa_id,projeto_id,nome,usuario_id,ordem) VALUES
        ('${id(401)}','${id(1)}','${id(301)}','da Ana','${id(100)}',1),
        ('${id(402)}','${id(1)}','${id(301)}','do Beto','${id(101)}',2),
        ('${id(403)}','${id(1)}','${id(301)}','sem responsável',NULL,3),
        ('${id(404)}','${id(1)}','${id(302)}','projeto do Beto, sem responsável',NULL,1),
        ('${id(405)}','${id(1)}',NULL,'solta, atividade da Ana',NULL,1),
        ('${id(406)}','${id(1)}','${id(303)}','de ninguém',NULL,1),
        ('${id(407)}','${id(2)}','${id(304)}','outra empresa','${id(104)}',1);
      INSERT INTO projetos_atividades(id,empresa_id,tarefa_id,nome,responsaveis) VALUES
        ('${id(501)}','${id(1)}','${id(405)}','atividade da Ana',ARRAY['${id(100)}'::uuid]),
        ('${id(502)}','${id(1)}','${id(402)}','atividade do Beto',ARRAY['${id(101)}'::uuid]);
      INSERT INTO projetos_tarefas_checklists(projetos_tarefas_id,atividade_id,descricao) VALUES
        ('${id(405)}','${id(501)}','item visível'),(NULL,'${id(502)}','item do Beto');
      INSERT INTO projetos_tarefas_comentarios(tarefa_id,texto) VALUES ('${id(401)}','meu'),('${id(402)}','privado');
      GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;
      GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO authenticated,service_role;
    `);
    // Políticas que já existem hoje: só a empresa.
    for (const t of ["projetos", "projetos_tarefas", "projetos_atividades"]) {
      await db.exec(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;
        CREATE POLICY empresa ON ${t} FOR ALL TO authenticated USING (app_is_master() OR empresa_id=app_usuario_empresa_id()) WITH CHECK (app_is_master() OR empresa_id=app_usuario_empresa_id());`);
    }
    for (const t of ["projetos_tarefas_checklists", "projetos_tarefas_comentarios", "projetos_atividades_dependencias"]) {
      await db.exec(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY; CREATE POLICY atual ON ${t} FOR ALL TO authenticated USING (true) WITH CHECK (true);`);
    }
    await db.exec(script); await db.exec(script); // reaplicável
  }, 30000);
  afterAll(() => db.close());

  it("leva o responsável único antigo para a lista de responsáveis", async () => {
    const r = await db.query<{ responsaveis: string[] }>(`SELECT responsaveis FROM projetos_tarefas WHERE id='${id(401)}'`);
    expect(r.rows[0]?.responsaveis).toEqual([id(100)]);
  });

  it("analista vê só a própria tarefa e a tarefa em que tem atividade", async () => {
    expect(await lista(100)).toEqual([id(401), id(405)]);
    expect(await ids(100, "SELECT id FROM projetos_tarefas")).toEqual([id(401), id(405)]);
  });

  it("Gestor do projeto vê todas as tarefas do projeto dele, inclusive sem responsável", async () => {
    expect(await lista(101)).toEqual([id(402), id(404)]);
  });

  it("perfil de gestão vê a empresa toda e o Master troca de empresa", async () => {
    expect(await lista(102)).toEqual([401, 402, 403, 404, 405, 406].map(id));
    expect(await lista(103, 2)).toEqual([id(407)]);
    expect(await lista(100, 2)).toEqual([id(401), id(405)]); // pedir outra empresa não amplia
  });

  it("projeto aparece para quem participa, é o Gestor do projeto ou criou", async () => {
    expect(await ids(100, "SELECT id FROM projetos")).toEqual([id(301)]);
    expect(await ids(101, "SELECT id FROM projetos")).toEqual([id(301), id(302)]);
    expect(await ids(102, "SELECT id FROM projetos")).toEqual([id(301), id(302), id(303)]);
  });

  it("atividades, checklists e comentários seguem a tarefa", async () => {
    expect(await ids(100, "SELECT id FROM projetos_atividades")).toEqual([id(501)]);
    expect(await como(100, "SELECT descricao FROM projetos_tarefas_checklists")).toEqual([{ descricao: "item visível" }]);
    expect(await como(100, "SELECT texto FROM projetos_tarefas_comentarios")).toEqual([{ texto: "meu" }]);
    expect((await como(102, "SELECT texto FROM projetos_tarefas_comentarios")).length).toBe(2);
  });

  it("ID conhecido não permite comentar, criar atividade nem alterar tarefa alheia", async () => {
    await expect(como(100, `INSERT INTO projetos_tarefas_comentarios(tarefa_id,texto) VALUES ('${id(402)}','invasão')`)).rejects.toThrow(/row-level security/);
    await expect(como(100, `INSERT INTO projetos_atividades(empresa_id,tarefa_id,nome) VALUES ('${id(1)}','${id(402)}','invasão')`)).rejects.toThrow(/row-level security/);
    expect(await como(100, `UPDATE projetos_tarefas SET nome='invadida' WHERE id='${id(402)}' RETURNING id`)).toEqual([]);
    expect(await como(100, `DELETE FROM projetos_tarefas WHERE id='${id(402)}' RETURNING id`)).toEqual([]);
  });

  it("analista cria tarefa para um colega e continua vendo o que abriu", async () => {
    const r = await como<{ id: string; criado_por: string }>(100,
      `INSERT INTO projetos_tarefas(empresa_id,nome,responsaveis) VALUES ('${id(1)}','pedido ao Beto',ARRAY['${id(101)}'::uuid]) RETURNING id, criado_por`);
    expect(r[0]?.criado_por).toBe(id(100));
    expect(await lista(100)).toContain(r[0]!.id);
    expect(await lista(101)).toContain(r[0]!.id);
  });

  it("gestor criando tarefa não vira 'quem abriu' (avisos de validação preservados)", async () => {
    const r = await como<{ criado_por: string | null }>(102, `INSERT INTO projetos_tarefas(empresa_id,nome) VALUES ('${id(1)}','da gestão') RETURNING criado_por`);
    expect(r[0]?.criado_por).toBeNull();
  });

  it("analista cria projeto, vê o projeto e as tarefas do modelo que importar", async () => {
    const p = await como<{ id: string }>(100, `INSERT INTO projetos(empresa_id,nome) VALUES ('${id(1)}','novo da Ana') RETURNING id`);
    const pid = p[0]!.id;
    await como(100, `INSERT INTO projetos_tarefas(empresa_id,projeto_id,nome) VALUES ('${id(1)}','${pid}','do modelo')`);
    expect(await ids(100, `SELECT id FROM projetos WHERE id='${pid}'`)).toEqual([pid]);
    expect((await como(100, `SELECT 1 FROM projetos_tarefas WHERE projeto_id='${pid}'`)).length).toBe(1);
    expect(await ids(101, `SELECT id FROM projetos WHERE id='${pid}'`)).toEqual([]);
  });

  it("analista pode repassar a própria tarefa a um colega; depois deixa de vê-la", async () => {
    await db.exec(`INSERT INTO projetos_tarefas(id,empresa_id,nome,responsaveis) VALUES ('${id(450)}','${id(1)}','a repassar',ARRAY['${id(100)}'::uuid])`);
    expect(await como(100, `UPDATE projetos_tarefas SET responsaveis=ARRAY['${id(101)}'::uuid] WHERE id='${id(450)}' RETURNING id`)).toEqual([{ id: id(450) }]);
    expect(await lista(100)).not.toContain(id(450));
    expect(await lista(101)).toContain(id(450));
  });

  it("participante não exclui o projeto; o Gestor do projeto e a gestão excluem", async () => {
    expect(await como(100, `DELETE FROM projetos WHERE id='${id(301)}' RETURNING id`)).toEqual([]);
    await db.exec(`INSERT INTO projetos(id,empresa_id,nome,gestor_id) VALUES ('${id(350)}','${id(1)}','apagável','${id(101)}'),('${id(351)}','${id(1)}','apagável 2',NULL)`);
    expect(await como(101, `DELETE FROM projetos WHERE id='${id(350)}' RETURNING id`)).toEqual([{ id: id(350) }]);
    expect(await como(102, `DELETE FROM projetos WHERE id='${id(351)}' RETURNING id`)).toEqual([{ id: id(351) }]);
  });

  it("link do cliente abre o projeto inteiro para anônimo e para colaborador de fora", async () => {
    type J = { j: { projeto: { id: string }; tarefas: { id: string }[] } | null };
    const fora = await como<J>(104, `SELECT compartilhado_projeto('${id(901)}') j`);
    expect(fora[0]?.j?.projeto.id).toBe(id(301));
    expect(fora[0]?.j?.tarefas.map((t) => t.id)).toEqual([id(401), id(402), id(403)]);
    await db.exec("SET ROLE anon");
    try {
      const anon = await db.query<J>(`SELECT compartilhado_projeto('${id(901)}') j`);
      expect(anon.rows[0]?.j?.tarefas.length).toBe(3);
      expect((await db.query<J>(`SELECT compartilhado_projeto('') j`)).rows[0]?.j ?? null).toBeNull();
      await expect(db.query("SELECT app_tarefas_visiveis()")).rejects.toThrow(/permission denied/);
    } finally { await db.exec("RESET ROLE"); }
  });

  it("automação do servidor continua vendo tudo", async () => {
    await db.exec("SELECT set_config('test.uid','',false); SET ROLE service_role");
    try { expect((await db.query<{ n: number }>("SELECT count(*)::int n FROM projetos_tarefas WHERE empresa_id='" + id(1) + "'")).rows[0]!.n).toBeGreaterThanOrEqual(6); }
    finally { await db.exec("RESET ROLE"); }
  });
});
