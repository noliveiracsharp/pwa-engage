import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite({ extensions: { pgcrypto } });
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const login = (n: number | null) => db.query("SELECT set_config('test.uid',$1,false)", [n === null ? "" : id(n)]);
const trocar = (alvo: number, senha = "nova-senha-1") => db.query("SELECT admin_set_user_password($1,$2)", [id(alvo), senha]);
const confere = async (alvo: number, senha: string) =>
  (await db.query<{ ok: boolean }>("SELECT encrypted_password = crypt($2, encrypted_password) ok FROM auth.users WHERE id=$1", [id(alvo), senha])).rows[0]?.ok;

// 1 ConectCon (Master 101 sem linha no menu, Administrador 102, Financeiro 103) · 2 GK (Administrador 105)
// 4 Condomínio administrado pela GK (morador 106) · 3 Zipp (usuário 107)
const DADOS = `
CREATE TABLE auth.users(id uuid PRIMARY KEY, encrypted_password text, updated_at timestamptz);
INSERT INTO empresas VALUES ('${id(1)}','ConectCon',null,null),('${id(2)}','GK',null,null),('${id(3)}','Zipp',null,null),
 ('${id(4)}','Condomínio Sol','${id(1)}','${id(2)}');
INSERT INTO perfil(id,descricao,ordem) VALUES ('${id(90)}','Master',0),('${id(91)}','Administrador',1),('${id(92)}','Financeiro',6);
INSERT INTO funcoes VALUES ('${id(71)}','/usuarios');
INSERT INTO menu(perfil_id,funcoes_id,can_read,can_create,can_update,can_delete,status) VALUES
 ('${id(91)}','${id(71)}',true,true,true,true,true),('${id(92)}','${id(71)}',true,false,false,false,true);
INSERT INTO usuarios VALUES ('${id(101)}','Master','m@x','${id(1)}','${id(90)}'),('${id(102)}','Adm','a@x','${id(1)}','${id(91)}'),
 ('${id(103)}','Fin','f@x','${id(1)}','${id(92)}'),('${id(105)}','Adm GK','g@x','${id(2)}','${id(91)}'),
 ('${id(106)}','Morador','r@x','${id(4)}','${id(92)}'),('${id(107)}','Zipp','z@x','${id(3)}','${id(92)}');
INSERT INTO auth.users(id, encrypted_password) SELECT id, 'antiga' FROM usuarios;
`;

describe("Alterar senha de usuários no PostgreSQL", () => {
  beforeAll(async () => {
    await db.exec(await readFile(new URL("../test/fixtures/perfis-empresa-schema.sql", import.meta.url), "utf8"));
    await db.exec(DADOS);
    const sql = await readFile(new URL("../../supabase/sql/conectcon-alterar-senha-master.sql", import.meta.url), "utf8");
    await db.exec(sql);
    await db.exec(sql);
  }, 30000);
  afterAll(() => db.close());

  it("o Master altera a senha de qualquer usuário, mesmo sem linha no menu", async () => {
    await login(101);
    await trocar(107, "senha-do-master");
    expect(await confere(107, "senha-do-master")).toBe(true);
    await trocar(102, "outra-senha");
    expect(await confere(102, "outra-senha")).toBe(true);
  });

  it("quem tem Alterar em Usuários troca a senha na própria empresa e na que administra", async () => {
    await login(102);
    await trocar(103, "da-empresa");
    expect(await confere(103, "da-empresa")).toBe(true);
    await login(105);
    await trocar(106, "do-condominio");
    expect(await confere(106, "do-condominio")).toBe(true);
  });

  it("não alcança outra empresa nem o Master", async () => {
    await login(105);
    await expect(trocar(107)).rejects.toThrow(/da sua empresa/);
    await expect(trocar(103)).rejects.toThrow(/da sua empresa/);
    await login(102);
    await expect(trocar(101)).rejects.toThrow(/Somente o Master/);
    expect(await confere(101, "nova-senha-1")).toBe(false);
  });

  it("sem Alterar em Usuários só troca a própria senha", async () => {
    await login(103);
    await expect(trocar(102)).rejects.toThrow(/Sem permissão/);
    await trocar(103, "minha-senha");
    expect(await confere(103, "minha-senha")).toBe(true);
  });

  it("recusa visitante e senha curta", async () => {
    await login(null);
    await expect(trocar(102)).rejects.toThrow(/Não autenticado/);
    await login(101);
    await expect(trocar(102, "123")).rejects.toThrow(/pelo menos 6/);
  });
});
