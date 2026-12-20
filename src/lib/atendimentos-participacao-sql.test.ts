import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
async function como<T>(u: number, q: string) {
  await db.exec(`RESET ROLE; SELECT set_config('test.uid','${id(u)}',false); SET ROLE authenticated;`);
  try { return (await db.query<T>(q)).rows; } finally { await db.exec("RESET ROLE"); }
}
const script = readFileSync("supabase/sql/conectcon-atendimentos-participacao.sql", "utf8");
const regras = async (t: string) => (await db.query<{ policyname: string }>(`SELECT policyname FROM pg_policies WHERE tablename='${t}' ORDER BY 1`)).rows.map((r) => r.policyname);

describe("Atendimentos: participação e etiquetas sob o perfil gestor", () => {
  beforeAll(async () => {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT nullif(current_setting('test.uid',true),'')::uuid$$;
      CREATE TABLE atendimentos(id uuid PRIMARY KEY, usuario_responsavel_id uuid, kanban_nome_id uuid);
      -- 301: Triagem assumida pela Ana (100); 302: conversa privada do Beto (101).
      INSERT INTO atendimentos VALUES ('${id(301)}','${id(100)}',NULL),('${id(302)}','${id(101)}','${id(31)}');
      CREATE FUNCTION app_atendimento_visivel(p_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
        $$SELECT coalesce((SELECT a.usuario_responsavel_id=auth.uid() FROM atendimentos a WHERE a.id=p_id),false)$$;
      CREATE TABLE atendimentos_participantes(atendimento_id uuid, usuario_id uuid);
      CREATE TABLE atendimentos_etiqueta(atendimento_id uuid, etiqueta_id uuid);
      GRANT USAGE ON SCHEMA public,auth TO authenticated;
      -- Estado deixado pelo script do perfil gestor em bases sem regra anterior: só a restritiva.
      ALTER TABLE atendimentos_participantes ENABLE ROW LEVEL SECURITY;
      CREATE POLICY atendimento_pai_escopo_gestor ON atendimentos_participantes AS RESTRICTIVE FOR ALL TO authenticated
        USING (app_atendimento_visivel(atendimento_id)) WITH CHECK (app_atendimento_visivel(atendimento_id));
      -- Etiquetas já tinham uma regra própria: precisa ser preservada.
      ALTER TABLE atendimentos_etiqueta ENABLE ROW LEVEL SECURITY;
      CREATE POLICY propria ON atendimentos_etiqueta FOR ALL TO authenticated USING (true) WITH CHECK (true);
      GRANT SELECT,INSERT,UPDATE,DELETE ON atendimentos_participantes, atendimentos_etiqueta TO authenticated;
    `);
  }, 30000);
  afterAll(() => db.close());

  it("antes do script, a restritiva sozinha recusa até a própria conversa (o erro relatado)", async () => {
    await expect(como(100, `INSERT INTO atendimentos_participantes VALUES ('${id(301)}','${id(100)}')`)).rejects.toThrow(/row-level security/);
  });
  it("depois do script (reaplicado), quem assumiu na Triagem registra a participação", async () => {
    await db.exec(script); await db.exec(script);
    await como(100, `INSERT INTO atendimentos_participantes VALUES ('${id(301)}','${id(100)}')`);
    expect(await como(100, "SELECT atendimento_id FROM atendimentos_participantes")).toEqual([{ atendimento_id: id(301) }]);
  });
  it("continua sem poder entrar na conversa privada do colega nem ler a participação dela", async () => {
    await expect(como(100, `INSERT INTO atendimentos_participantes VALUES ('${id(302)}','${id(100)}')`)).rejects.toThrow(/row-level security/);
    expect(await como(101, "SELECT atendimento_id FROM atendimentos_participantes")).toEqual([]);
  });
  it("cria a permissão base só onde faltava e preserva as regras existentes", async () => {
    expect(await regras("atendimentos_participantes")).toEqual(["atendimento_pai_acesso", "atendimento_pai_escopo_gestor"]);
    expect(await regras("atendimentos_etiqueta")).toEqual(["propria"]);
  });
  it("exige o script do perfil gestor antes", async () => {
    const outro = new PGlite();
    try {
      await outro.exec("CREATE ROLE authenticated; CREATE ROLE service_role;");
      await expect(outro.exec(script)).rejects.toThrow(/conectcon-perfil-gestor-atendimentos/);
    } finally { await outro.close(); }
  });
});

describe("Conferência dos scripts instalados", () => {
  it("é somente leitura e aponta o que falta e o que já está instalado", async () => {
    const banco = new PGlite();
    try {
      await banco.exec(`CREATE FUNCTION app_ve_tudo() RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
        CREATE TABLE atendimentos_participantes(atendimento_id uuid); ALTER TABLE atendimentos_participantes ENABLE ROW LEVEL SECURITY;
        CREATE POLICY so_restritiva ON atendimentos_participantes AS RESTRICTIVE USING (true);`);
      const sql = readFileSync("supabase/sql/conectcon-conferir-scripts.sql", "utf8");
      expect(sql).not.toMatch(/\b(insert|update|delete|alter|create|drop|grant)\b/i);
      const linhas = (await banco.query<{ script: string; situacao: string }>(sql)).rows;
      const de = (s: string) => linhas.find((l) => l.script === s)?.situacao;
      expect(linhas).toHaveLength(18);
      expect(de("conectcon-perfil-gestor.sql")).toBe("instalado");
      expect(de("conectcon-widget-fluxos.sql")).toBe("FALTA RODAR");
      expect(de("conectcon-atendimentos-participacao.sql")).toBe("FALTA RODAR");
    } finally { await banco.close(); }
  });
});
