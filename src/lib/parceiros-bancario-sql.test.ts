import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const login = (n: number | null) => db.query("SELECT set_config('test.uid',$1,false)", [n === null ? "" : id(n)]);
const salvar = (parceiro: number, dados: Record<string, string>, empresa: number | null = null) =>
  db.query("SELECT fn_parceiro_bancario_salvar($1,$2::jsonb,$3)", [id(parceiro), JSON.stringify(dados), empresa === null ? null : id(empresa)]);
const ler = async (parceiro: number) =>
  (await db.query<{ d: Record<string, string | null> | null }>("SELECT fn_parceiro_bancario($1) d", [id(parceiro)])).rows[0]?.d ?? null;
const lista = async () => (await db.query<{ parceiro_id: string; pix_chave: string }>("SELECT parceiro_id, pix_chave FROM fn_parceiros_bancarios()")).rows;

// Empresas 1 (ConectCon) e 2 (Zipp). Fornecedor 11 é da ConectCon, 12 é da Zipp, 13 só aparece em um título da ConectCon.
// Usuário 101 trabalha na ConectCon e 102 na Zipp.
const ESQUEMA = `
CREATE SCHEMA auth;
CREATE ROLE anon; CREATE ROLE authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE TABLE usuarios(id uuid PRIMARY KEY, empresa_id uuid);
CREATE TABLE parceiros(id uuid PRIMARY KEY, empresa_id uuid, razao_social text);
CREATE TABLE financeiro_titulos(id uuid PRIMARY KEY, empresa_id uuid, parceiro_id uuid);
CREATE FUNCTION fin_rpc_empresa(p uuid) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT u.empresa_id FROM usuarios u WHERE u.id = auth.uid() AND (p IS NULL OR p = u.empresa_id) $$;
INSERT INTO usuarios VALUES ('${id(101)}','${id(1)}'),('${id(102)}','${id(2)}');
INSERT INTO parceiros VALUES ('${id(11)}','${id(1)}','Maria Folha'),('${id(12)}','${id(2)}','João Zipp'),('${id(13)}',NULL,'Prestador');
INSERT INTO financeiro_titulos VALUES ('${id(900)}','${id(1)}','${id(13)}');
`;
const PIX = { pix_tipo: "cpf", pix_chave: "52998224725" };

describe("Dados bancários do fornecedor no banco", () => {
  beforeAll(async () => {
    await db.exec(ESQUEMA);
    const sql = await readFile(new URL("../../supabase/sql/conectcon-parceiros-bancario.sql", import.meta.url), "utf8");
    await db.exec(sql);
    await db.exec(sql); // rodar de novo não quebra nem apaga
  }, 30000);
  afterAll(() => db.close());

  it("grava e devolve o Pix e a conta do fornecedor da própria empresa", async () => {
    await login(101);
    await salvar(11, { ...PIX, banco_codigo: "077", banco_nome: "Banco Inter", agencia: "0001", conta: "12345-6", conta_tipo: "corrente" });
    expect(await ler(11)).toMatchObject({ pix_tipo: "cpf", pix_chave: "52998224725", banco_codigo: "077", agencia: "0001", conta: "12345-6" });
    expect(await lista()).toEqual([{ parceiro_id: id(11), pix_chave: "52998224725" }]);
  });

  it("regravar atualiza a mesma linha, sem duplicar", async () => {
    await login(101);
    await salvar(11, { pix_tipo: "email", pix_chave: "maria@empresa.com" });
    expect(await ler(11)).toMatchObject({ pix_tipo: "email", pix_chave: "maria@empresa.com", banco_codigo: null, agencia: null });
    expect((await lista()).length).toBe(1);
  });

  it("outra empresa não lê nem altera o dado bancário", async () => {
    await login(102);
    expect(await ler(11)).toBeNull();
    expect(await lista()).toEqual([]);
    await expect(salvar(11, PIX)).rejects.toThrow(/fornecedor/);
    await expect(salvar(11, PIX, 1)).rejects.toThrow(/empresa/);
    await login(null);
    expect(await ler(11)).toBeNull();
    await expect(salvar(11, PIX)).rejects.toThrow(/empresa/);
  });

  it("aceita o prestador que só aparece em um título da empresa", async () => {
    await login(101);
    await salvar(13, { pix_tipo: "telefone", pix_chave: "+5512999990000" });
    expect((await ler(13))?.["pix_chave"]).toBe("+5512999990000");
  });

  it("recusa chave que não combina com o tipo e conta pela metade", async () => {
    await login(101);
    await expect(salvar(11, { pix_tipo: "cpf", pix_chave: "123" })).rejects.toThrow(/não combina/);
    await expect(salvar(11, { pix_chave: "52998224725" })).rejects.toThrow(/tipo da chave/);
    await expect(salvar(11, { ...PIX, agencia: "0001" })).rejects.toThrow(/banco, agência e conta/);
  });

  it("gravar tudo em branco apaga o registro", async () => {
    await login(101);
    await salvar(13, {});
    expect(await ler(13)).toBeNull();
  });

  it("a tabela não é lida diretamente", async () => {
    const r = await db.query<{ n: number }>(
      "SELECT count(*)::int n FROM information_schema.role_table_grants WHERE table_name='parceiros_bancarios' AND grantee IN ('anon','authenticated')");
    expect(r.rows[0]?.n).toBe(0);
    const p = await db.query<{ n: number }>("SELECT count(*)::int n FROM pg_policies WHERE tablename='parceiros_bancarios'");
    expect(p.rows[0]?.n).toBe(0);
  });
});
