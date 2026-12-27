import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";

const ler = (f: string) => readFileSync(`supabase/sql/${f}`, "utf8");
const EU = "11111111-1111-1111-1111-111111111111";
const OUTRO = "22222222-2222-2222-2222-222222222222";

async function banco() {
  const db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ select '{}'::jsonb $$;
    CREATE TABLE usuarios(id uuid PRIMARY KEY, nome text, email text, foto text, cpf text, cargo text, telefone text);
    INSERT INTO usuarios(id, nome, email, cargo) VALUES('${EU}','Nilton Souza','n@x.com','Diretor'),('${OUTRO}','Ana','a@x.com','Suporte');`);
  await db.exec(ler("conectcon-meus-dados-morador.sql"));
  return db;
}
const salvar = (db: PGlite, dados: object) => db.query(`select set_config('t.uid','${EU}',false); `).then(() => db.query("select public.meu_usuario_salvar($1::jsonb) as r", [JSON.stringify(dados)]));
const apelido = async (db: PGlite, id = EU) => (await db.query<{ v: string | null }>(`select nome_atendimento as v from usuarios where id='${id}'`)).rows[0]?.v;

describe("nome no atendimento no banco", { timeout: 60000 }, () => {
  it("antes do script, Meus Dados continua salvando e ignora o campo novo", async () => {
    const db = await banco();
    await salvar(db, { nome: "Nilton S.", cargo: "Diretor", nome_atendimento: "Suporte" });
    expect((await db.query<{ nome: string }>(`select nome from usuarios where id='${EU}'`)).rows[0]?.nome).toBe("Nilton S.");
  });

  it("depois do script grava, limpa e apaga só o nome de atendimento do próprio usuário", async () => {
    const db = await banco();
    await db.exec(ler("conectcon-usuarios-nome-atendimento.sql"));
    await db.exec(ler("conectcon-usuarios-nome-atendimento.sql")); // idempotente
    await salvar(db, { nome: "Nilton Souza", nome_atendimento: "  *Equipe*   Suporte " });
    expect(await apelido(db)).toBe("Equipe Suporte");
    expect(await apelido(db, OUTRO)).toBeNull();
    // Salvar sem enviar o campo não apaga o que estava gravado.
    await salvar(db, { nome: "Nilton Souza", cargo: "Diretor" });
    expect(await apelido(db)).toBe("Equipe Suporte");
    await salvar(db, { nome: "Nilton Souza", nome_atendimento: "x".repeat(60) });
    expect(await apelido(db)).toHaveLength(40);
    await salvar(db, { nome: "Nilton Souza", nome_atendimento: "   " });
    expect(await apelido(db)).toBeNull();
    expect((await db.query<{ nome: string; cargo: string }>(`select nome, cargo from usuarios where id='${EU}'`)).rows[0]).toEqual({ nome: "Nilton Souza", cargo: "Diretor" });
  });

  it("gravação direta acima de 40 caracteres é recusada", async () => {
    const db = await banco();
    await db.exec(ler("conectcon-usuarios-nome-atendimento.sql"));
    await expect(db.exec(`update usuarios set nome_atendimento = repeat('a', 41) where id='${EU}'`)).rejects.toThrow();
  });
});
