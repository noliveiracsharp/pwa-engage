import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const sql = (nome: string) => readFile(new URL(`../../supabase/sql/${nome}`, import.meta.url), "utf8");
/** Executa como o usuário logado (papel authenticated, com RLS); devolve o erro em vez de lançar. */
async function como(n: number, consulta: string): Promise<{ linhas: number; erro: string }> {
  await db.exec(`RESET ROLE; SELECT set_config('test.uid','${id(n)}',false); SET ROLE authenticated;`);
  try { const r = await db.query(consulta); return { linhas: r.rows.length || (r.affectedRows ?? 0), erro: "" }; }
  catch (e) { return { linhas: 0, erro: e instanceof Error ? e.message : String(e) }; }
  finally { await db.exec("RESET ROLE;"); }
}
const valor = async <T>(consulta: string) => (await db.query<{ v: T }>(consulta)).rows[0]?.v;

// Empresa 1: Master 100, Gil 101 (gestor), Ana 102 (analista).
const ESQUEMA = `
CREATE SCHEMA auth; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE TABLE empresas(id uuid PRIMARY KEY, nome text);
CREATE TABLE perfil(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), descricao text, ordem int4, empresa_id uuid);
CREATE TABLE usuarios(id uuid PRIMARY KEY, nome text, email text, empresa_id uuid, perfil_id uuid, meta_mensal numeric NOT NULL DEFAULT 0);
CREATE TABLE orcamentos(id uuid PRIMARY KEY, empresa_id uuid, usuario_id uuid, criado_por uuid, numero text);
CREATE TABLE orcamento_itens(id uuid PRIMARY KEY, orcamento_id uuid REFERENCES orcamentos(id));
CREATE TABLE kanban_etapas(id uuid PRIMARY KEY, descricao text, probabilidade int);
CREATE TABLE cotacoes(id uuid PRIMARY KEY, empresa_id uuid, numero text, status text);
CREATE TABLE compras_workflow_config(empresa_id uuid PRIMARY KEY, ativo boolean NOT NULL DEFAULT false, valor_minimo numeric NOT NULL DEFAULT 0);
CREATE FUNCTION fin_rpc_empresa(p uuid) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS
  $$ SELECT coalesce(p, (SELECT empresa_id FROM usuarios WHERE id = auth.uid())) $$;
INSERT INTO empresas VALUES ('${id(1)}','A'),('${id(2)}','B');
INSERT INTO perfil(id,descricao,ordem,empresa_id) VALUES ('${id(90)}','Master',0,null),('${id(91)}','Gerente',2,'${id(1)}'),('${id(92)}','Analista',5,'${id(1)}');
INSERT INTO usuarios(id,nome,email,empresa_id,perfil_id) VALUES ('${id(100)}','M','m@x','${id(1)}','${id(90)}'),
 ('${id(101)}','Gil','g@x','${id(1)}','${id(91)}'),('${id(102)}','Ana','a@x','${id(1)}','${id(92)}');
INSERT INTO kanban_etapas VALUES ('${id(61)}','Proposta',30);
INSERT INTO cotacoes VALUES ('${id(71)}','${id(1)}','COT-1','pendente');
INSERT INTO compras_workflow_config(empresa_id) VALUES ('${id(1)}');
GRANT USAGE ON SCHEMA public, auth TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['orcamentos','orcamento_itens','usuarios','kanban_etapas','cotacoes','compras_workflow_config'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY auth_all ON %I FOR ALL TO authenticated USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
`;

describe("Perfil gestor em Relatórios Comerciais e Cotações & Compras (PostgreSQL)", () => {
  beforeAll(async () => {
    await db.exec(ESQUEMA);
    await db.exec(await sql("conectcon-perfil-gestor.sql"));
    await db.exec(`UPDATE perfil SET is_gestor = false WHERE id = '${id(92)}'`);
    const script = await sql("conectcon-perfil-gestor-relatorios-compras.sql");
    await db.exec(script);
    await db.exec(script); // reaplicável
  }, 60_000);
  afterAll(async () => { await db.close(); });

  it("só a gestão altera a meta de vendas", async () => {
    const ana = await como(102, `UPDATE usuarios SET meta_mensal = 9000 WHERE id = '${id(102)}'`);
    expect(ana.erro).toMatch(/perfil de gestão pode alterar a meta/);
    expect(Number(await valor(`SELECT meta_mensal AS v FROM usuarios WHERE id = '${id(102)}'`))).toBe(0);
    expect((await como(101, `UPDATE usuarios SET meta_mensal = 5000 WHERE id = '${id(102)}'`)).erro).toBe("");
    expect((await como(100, `UPDATE usuarios SET meta_mensal = 7000 WHERE id = '${id(102)}'`)).erro).toBe("");
    expect(Number(await valor(`SELECT meta_mensal AS v FROM usuarios WHERE id = '${id(102)}'`))).toBe(7000);
  });

  it("quem não é gestor continua salvando o próprio cadastro sem tocar na meta", async () => {
    const r = await como(102, `UPDATE usuarios SET nome = 'Ana Lima', meta_mensal = 7000 WHERE id = '${id(102)}'`);
    expect(r.erro).toBe("");
    expect(await valor(`SELECT nome AS v FROM usuarios WHERE id = '${id(102)}'`)).toBe("Ana Lima");
  });

  it("só a gestão altera a probabilidade da etapa; o nome da etapa segue livre", async () => {
    expect((await como(102, `UPDATE kanban_etapas SET probabilidade = 90`)).erro).toMatch(/probabilidade das etapas/);
    expect((await como(102, `UPDATE kanban_etapas SET descricao = 'Proposta enviada'`)).erro).toBe("");
    expect((await como(101, `UPDATE kanban_etapas SET probabilidade = 45`)).erro).toBe("");
    expect(await valor(`SELECT probabilidade AS v FROM kanban_etapas`)).toBe(45);
  });

  it("todos leem as regras de aprovação e as cotações; só a gestão altera as regras", async () => {
    expect((await como(102, `SELECT 1 FROM compras_workflow_config`)).linhas).toBe(1);
    expect((await como(102, `SELECT 1 FROM cotacoes`)).linhas).toBe(1);
    expect((await como(102, `UPDATE cotacoes SET status = 'em_cotacao'`)).linhas).toBe(1);
    expect((await como(102, `UPDATE compras_workflow_config SET ativo = true`)).linhas).toBe(0);
    expect((await como(102, `DELETE FROM compras_workflow_config`)).linhas).toBe(0);
    expect((await como(102, `INSERT INTO compras_workflow_config(empresa_id) VALUES ('${id(2)}')`)).erro).toMatch(/row-level security/);
    expect(await valor(`SELECT ativo AS v FROM compras_workflow_config WHERE empresa_id = '${id(1)}'`)).toBe(false);
    expect((await como(101, `UPDATE compras_workflow_config SET ativo = true`)).linhas).toBe(1);
    expect((await como(100, `INSERT INTO compras_workflow_config(empresa_id) VALUES ('${id(2)}')`)).erro).toBe("");
  });

  it("a automação do servidor (sem usuário) não é barrada", async () => {
    await db.exec(`RESET ROLE; SELECT set_config('test.uid','',false);`);
    await db.exec(`UPDATE usuarios SET meta_mensal = 1 WHERE id = '${id(102)}'; UPDATE kanban_etapas SET probabilidade = 10;`);
    expect(await valor(`SELECT probabilidade AS v FROM kanban_etapas`)).toBe(10);
  });
});
