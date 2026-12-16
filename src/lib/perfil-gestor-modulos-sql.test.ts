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
const nomes = async (n: number, consulta: string) => (await como<{ nome: string }>(n, consulta)).map((r) => r.nome).sort();
const valor = async <T>(consulta: string) => (await db.query<{ v: T }>(consulta)).rows[0]?.v;

// Empresa 1: Master 100, Gil 101 (gestor), Ana 102 e Beto 103 (analistas).
// Oferta 11 é da Ana; Oferta 12 é do Beto.
const ESQUEMA = `
CREATE SCHEMA auth; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE TABLE empresas(id uuid PRIMARY KEY, nome text);
CREATE TABLE perfil(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), descricao text, ordem int4, empresa_id uuid);
CREATE TABLE usuarios(id uuid PRIMARY KEY, nome text, email text, empresa_id uuid, perfil_id uuid);
CREATE TABLE orcamentos(id uuid PRIMARY KEY, empresa_id uuid, usuario_id uuid, criado_por uuid, numero text);
CREATE TABLE orcamento_itens(id uuid PRIMARY KEY, orcamento_id uuid REFERENCES orcamentos(id));
CREATE TABLE orcamento_comissoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, orcamento_id uuid, beneficiario_id uuid, nome text, valor numeric, valor_pago numeric DEFAULT 0, status text DEFAULT 'prevista');
CREATE TABLE comissao_papeis(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, nome text, pct_produto numeric DEFAULT 0);
CREATE TABLE comissao_parametros(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, natureza text, imposto_pct numeric DEFAULT 0);
CREATE TABLE despesas_lancamentos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, usuario_id uuid, nome text, valor numeric, status text DEFAULT 'pendente');
CREATE FUNCTION fin_rpc_empresa(p uuid) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS
  $$ SELECT coalesce(p, (SELECT empresa_id FROM usuarios WHERE id = auth.uid())) $$;
INSERT INTO empresas VALUES ('${id(1)}','A');
INSERT INTO perfil(id,descricao,ordem,empresa_id) VALUES ('${id(90)}','Master',0,null),('${id(91)}','Gerente',2,'${id(1)}'),('${id(92)}','Analista',5,'${id(1)}');
INSERT INTO usuarios VALUES ('${id(100)}','M','m@x','${id(1)}','${id(90)}'),('${id(101)}','Gil','g@x','${id(1)}','${id(91)}'),
 ('${id(102)}','Ana','a@x','${id(1)}','${id(92)}'),('${id(103)}','Beto','b@x','${id(1)}','${id(92)}');
INSERT INTO orcamentos VALUES ('${id(11)}','${id(1)}','${id(102)}',null,'ana'),('${id(12)}','${id(1)}','${id(103)}',null,'beto');
INSERT INTO orcamento_comissoes(id,empresa_id,orcamento_id,beneficiario_id,nome,valor) VALUES
 ('${id(31)}','${id(1)}','${id(11)}','${id(102)}','ana-na-oferta-da-ana',100),
 ('${id(32)}','${id(1)}','${id(11)}','${id(103)}','beto-na-oferta-da-ana',50),
 ('${id(33)}','${id(1)}','${id(12)}','${id(103)}','beto-na-oferta-do-beto',100),
 ('${id(34)}','${id(1)}','${id(12)}','${id(102)}','ana-na-oferta-do-beto',10),
 ('${id(35)}','${id(1)}','${id(12)}',null,'fundo-na-oferta-do-beto',5);
INSERT INTO comissao_papeis(id,empresa_id,nome,pct_produto) VALUES ('${id(41)}','${id(1)}','Vendas',5);
INSERT INTO despesas_lancamentos(id,empresa_id,usuario_id,nome,valor) VALUES
 ('${id(51)}','${id(1)}','${id(102)}','da-ana',80),('${id(52)}','${id(1)}','${id(103)}','do-beto',40);
GRANT USAGE ON SCHEMA public, auth TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['orcamentos','orcamento_itens','orcamento_comissoes','comissao_papeis','comissao_parametros','despesas_lancamentos'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY auth_all ON %I FOR ALL TO authenticated USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
`;
const COMISSOES = ["ana-na-oferta-da-ana", "ana-na-oferta-do-beto", "beto-na-oferta-da-ana", "beto-na-oferta-do-beto", "fundo-na-oferta-do-beto"];

describe("Perfil gestor em Comissões e Reembolsos (PostgreSQL)", () => {
  beforeAll(async () => {
    await db.exec(ESQUEMA);
    const script = await sql("conectcon-perfil-gestor-comissoes-reembolsos.sql");
    await expect(db.exec(script)).rejects.toThrow(/conectcon-perfil-gestor\.sql/);
    await db.exec("ROLLBACK");
    await db.exec(await sql("conectcon-perfil-gestor.sql"));
    await db.exec(script);
    await db.exec(script); // rodar de novo não muda nada
  }, 30000);
  afterAll(() => db.close());

  it("ao instalar, com todos os perfis ainda gestores, ninguém perde visão", async () => {
    expect(await nomes(102, "SELECT nome FROM orcamento_comissoes")).toEqual(COMISSOES);
    expect(await nomes(102, "SELECT nome FROM despesas_lancamentos")).toEqual(["da-ana", "do-beto"]);
  });

  it("quem não é gestor vê as comissões em que é beneficiário e as das Ofertas dele", async () => {
    await db.exec(`UPDATE perfil SET is_gestor=false WHERE id='${id(92)}'`);
    expect(await nomes(102, "SELECT nome FROM orcamento_comissoes")).toEqual(["ana-na-oferta-da-ana", "ana-na-oferta-do-beto", "beto-na-oferta-da-ana"]);
    expect(await nomes(103, "SELECT nome FROM orcamento_comissoes")).toEqual(["ana-na-oferta-do-beto", "beto-na-oferta-da-ana", "beto-na-oferta-do-beto", "fundo-na-oferta-do-beto"]);
    expect(await nomes(101, "SELECT nome FROM orcamento_comissoes")).toEqual(COMISSOES);
    expect(await nomes(100, "SELECT nome FROM orcamento_comissoes")).toEqual(COMISSOES);
  });

  it("só o gestor registra pagamento de comissão", async () => {
    await como(102, `UPDATE orcamento_comissoes SET valor_pago=100, status='paga' WHERE id='${id(31)}'`);
    expect(await valor<string>(`SELECT status v FROM orcamento_comissoes WHERE id='${id(31)}'`)).toBe("prevista");
    await como(101, `UPDATE orcamento_comissoes SET valor_pago=100, status='paga' WHERE id='${id(31)}'`);
    expect(await valor<string>(`SELECT status v FROM orcamento_comissoes WHERE id='${id(31)}'`)).toBe("paga");
  });

  it("na Oferta dele, o vendedor ainda refaz o registro das comissões sem duplicar as dos colegas", async () => {
    await como(102, `DELETE FROM orcamento_comissoes WHERE orcamento_id='${id(11)}' AND status<>'paga'`);
    await como(102, `INSERT INTO orcamento_comissoes(empresa_id,orcamento_id,beneficiario_id,nome,valor) VALUES ('${id(1)}','${id(11)}','${id(103)}','beto-na-oferta-da-ana',50)`);
    expect(await valor<number>(`SELECT count(*)::int v FROM orcamento_comissoes WHERE orcamento_id='${id(11)}'`)).toBe(2);
    expect(await valor<number>(`SELECT count(*)::int v FROM orcamento_comissoes WHERE orcamento_id='${id(12)}'`)).toBe(3);
  });

  it("todos leem os papéis de comissão, mas só o gestor altera a configuração", async () => {
    expect(await como(102, "SELECT nome FROM comissao_papeis")).toEqual([{ nome: "Vendas" }]);
    await como(102, `UPDATE comissao_papeis SET pct_produto=90 WHERE id='${id(41)}'`);
    await como(102, `DELETE FROM comissao_papeis WHERE id='${id(41)}'`);
    await expect(como(102, `INSERT INTO comissao_papeis(empresa_id,nome) VALUES ('${id(1)}','Extra')`)).rejects.toThrow(/row-level security/);
    await expect(como(102, `INSERT INTO comissao_parametros(empresa_id,natureza) VALUES ('${id(1)}','produto')`)).rejects.toThrow(/row-level security/);
    expect(await valor<string>(`SELECT pct_produto::text v FROM comissao_papeis WHERE id='${id(41)}'`)).toBe("5");
    await como(101, `UPDATE comissao_papeis SET pct_produto=6 WHERE id='${id(41)}'`);
    expect(await valor<string>(`SELECT pct_produto::text v FROM comissao_papeis WHERE id='${id(41)}'`)).toBe("6");
  });

  it("quem não é gestor vê só os próprios reembolsos; gestor e Master veem todos", async () => {
    expect(await nomes(102, "SELECT nome FROM despesas_lancamentos")).toEqual(["da-ana"]);
    expect(await nomes(103, "SELECT nome FROM despesas_lancamentos")).toEqual(["do-beto"]);
    expect(await nomes(101, "SELECT nome FROM despesas_lancamentos")).toEqual(["da-ana", "do-beto"]);
    expect(await nomes(100, "SELECT nome FROM despesas_lancamentos")).toEqual(["da-ana", "do-beto"]);
  });

  it("quem não é gestor lança e edita o próprio reembolso, mas não aprova nem reprova, nem o dele", async () => {
    await como(102, `UPDATE despesas_lancamentos SET valor=90 WHERE id='${id(51)}'`);
    expect(await valor<string>(`SELECT valor::text v FROM despesas_lancamentos WHERE id='${id(51)}'`)).toBe("90");
    await como(102, `INSERT INTO despesas_lancamentos(empresa_id,usuario_id,nome,valor,status) VALUES ('${id(1)}','${id(102)}','nova-da-ana',10,'pendente')`);
    await expect(como(102, `UPDATE despesas_lancamentos SET status='aprovado' WHERE id='${id(51)}'`)).rejects.toThrow(/perfil de gestão/);
    await expect(como(102, `UPDATE despesas_lancamentos SET status='reprovado' WHERE id='${id(51)}'`)).rejects.toThrow(/perfil de gestão/);
    await expect(como(102, `INSERT INTO despesas_lancamentos(empresa_id,usuario_id,nome,valor,status) VALUES ('${id(1)}','${id(102)}','x',10,'aprovado')`)).rejects.toThrow(/perfil de gestão/);
    await como(102, `UPDATE despesas_lancamentos SET status='aprovado' WHERE id='${id(52)}'`); // do colega: nem enxerga
    expect(await valor<number>("SELECT count(*)::int v FROM despesas_lancamentos WHERE status<>'pendente'")).toBe(0);
  });

  it("o gestor aprova e reprova; a automação do servidor (sem usuário) não é travada", async () => {
    await como(101, `UPDATE despesas_lancamentos SET status='aprovado' WHERE id='${id(51)}'`);
    await como(100, `UPDATE despesas_lancamentos SET status='reprovado' WHERE id='${id(52)}'`);
    expect(await valor<string>(`SELECT status v FROM despesas_lancamentos WHERE id='${id(51)}'`)).toBe("aprovado");
    expect(await valor<string>(`SELECT status v FROM despesas_lancamentos WHERE id='${id(52)}'`)).toBe("reprovado");
    await db.exec("RESET ROLE; SELECT set_config('test.uid','',false);");
    await db.exec(`UPDATE despesas_lancamentos SET status='pendente' WHERE id='${id(52)}'`);
    expect(await valor<string>(`SELECT status v FROM despesas_lancamentos WHERE id='${id(52)}'`)).toBe("pendente");
  });
});
