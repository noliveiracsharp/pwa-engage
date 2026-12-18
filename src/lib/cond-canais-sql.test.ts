import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
type Elo = { id: string; papel: string; nome: string; tem_email: boolean; tem_whatsapp: boolean; email_canal_id?: string | null };

/** Sessão simulada: quem é, de qual empresa, se é Master e de qual condomínio é gestor. */
async function sessao(o: { uid: number | null; emp?: number; master?: boolean; gestor?: number }) {
  await db.query("SELECT set_config('test.uid',$1,false), set_config('test.emp',$2,false), set_config('test.master',$3,false), set_config('test.gestor',$4,false)",
    [o.uid === null ? "" : id(o.uid), o.emp ? id(o.emp) : "", o.master ? "true" : "false", o.gestor ? id(o.gestor) : ""]);
}
const cadeia = async (cond: number) => (await db.query<{ v: Elo[] }>("SELECT cond_envio_cadeia($1) v", [id(cond)])).rows[0]?.v ?? [];
const bool = async (sql: string, args: unknown[] = []) => (await db.query<{ v: boolean }>(sql, args)).rows[0]?.v;

// 1 ConectCon (cadastrou) · 2 GK (administradora) · 3 Zipp (terceira) · 4 Condomínio Sol (pai 1, administradora 2)
// 5 Condomínio Lua (pai 3). Usuários: 101 equipe ConectCon · 106 morador do Sol · 107 síndico do Sol · 108 morador da Lua
// 109 administrativo que também mora no Sol · 110 morador do Sol sem login.
const ESQUEMA = `
CREATE SCHEMA auth;
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE FUNCTION app_is_master() RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('test.master',true),'false')='true' $$;
CREATE FUNCTION app_usuario_empresa_id() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.emp',true),'')::uuid $$;
CREATE TABLE empresas(id uuid PRIMARY KEY, nome text, titulo text, empresa_pai_id uuid, administradora_id uuid);
CREATE TABLE parceiros(id uuid PRIMARY KEY, empresa_id uuid, administradora_id uuid, parceiro_pai_id uuid);
CREATE TABLE usuarios(id uuid PRIMARY KEY, nome text, email text, celular text, empresa_id uuid, tipo_acesso text);
CREATE TABLE cond_unidades(id uuid PRIMARY KEY, condominio_id uuid);
CREATE TABLE cond_unidades_vinculos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), cond_unidade_id uuid, usuario_id uuid);
CREATE FUNCTION cond_empresas_visiveis() RETURNS SETOF uuid LANGUAGE sql AS $$
  SELECT id FROM empresas WHERE id = app_usuario_empresa_id() OR empresa_pai_id = app_usuario_empresa_id() $$;
CREATE FUNCTION cond_atend_eh_gestor(p uuid) RETURNS boolean LANGUAGE sql AS $$
  SELECT app_is_master() OR p::text = current_setting('test.gestor',true) $$;
CREATE FUNCTION cond_pode_gerir_usuario(p uuid) RETURNS boolean LANGUAGE sql AS $$
  SELECT app_is_master() OR EXISTS (SELECT 1 FROM cond_unidades_vinculos v JOIN cond_unidades u ON u.id = v.cond_unidade_id
    WHERE v.usuario_id = p AND (u.condominio_id IN (SELECT cond_empresas_visiveis()) OR u.condominio_id::text = current_setting('test.gestor',true))) $$;
CREATE TABLE empresas_instancias(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, tipo text, instance_id text, token text, status boolean DEFAULT true, finalidade text);
CREATE TABLE empresas_email_config(empresa_id uuid PRIMARY KEY, email_modo text NOT NULL DEFAULT 'proprio', smtp_host text, smtp_porta int DEFAULT 465, smtp_usuario text,
  remetente_nome text, remetente_email text, responder_para text, atualizado_em timestamptz DEFAULT now());
CREATE TABLE empresas_email_segredos(empresa_id uuid PRIMARY KEY, smtp_senha text, atualizado_em timestamptz DEFAULT now());
CREATE TABLE empresas_email_canais(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid NOT NULL, nome text NOT NULL, finalidades text[] NOT NULL DEFAULT '{}',
  padrao boolean NOT NULL DEFAULT false, ativo boolean NOT NULL DEFAULT true, email_modo text NOT NULL DEFAULT 'proprio', smtp_host text, smtp_usuario text, criado_em timestamptz DEFAULT now());
CREATE TABLE empresas_email_canais_segredos(canal_id uuid PRIMARY KEY, smtp_senha text, atualizado_em timestamptz DEFAULT now());
ALTER TABLE empresas_email_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE empresas_email_canais ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA public, auth TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth, public TO authenticated;
GRANT SELECT, INSERT, UPDATE ON empresas_email_config, empresas_email_canais TO authenticated;
INSERT INTO empresas VALUES ('${id(1)}','ConectCon',null,null,null),('${id(2)}','GK Administradora','GK',null,null),('${id(3)}','Zipp',null,null,null),
 ('${id(4)}','Condomínio Sol',null,'${id(1)}','${id(2)}'),('${id(5)}','Condomínio Lua',null,'${id(3)}',null);
INSERT INTO usuarios VALUES ('${id(101)}','Ana Equipe','ana@x','11999990001','${id(1)}','backoffice'),
 ('${id(106)}','Rui Morador','RUI@x','(11) 98888-0002','${id(4)}','morador'),('${id(107)}','Sara Síndica','sara@x',null,'${id(4)}','morador'),
 ('${id(108)}','Leo Lua','leo@x','11977770003','${id(5)}','morador'),('${id(109)}','Bia Administrativa','bia@x','11966660004','${id(1)}','backoffice'),
 ('${id(110)}','Caio Sem Login','caio@x',null,'${id(4)}','morador');
INSERT INTO auth.users SELECT id FROM usuarios WHERE id <> '${id(110)}';
INSERT INTO cond_unidades VALUES ('${id(41)}','${id(4)}'),('${id(51)}','${id(5)}');
INSERT INTO cond_unidades_vinculos(cond_unidade_id,usuario_id) VALUES ('${id(41)}','${id(106)}'),('${id(41)}','${id(107)}'),
 ('${id(51)}','${id(108)}'),('${id(41)}','${id(109)}'),('${id(41)}','${id(110)}');
`;

describe("Canais de envio do condomínio no PostgreSQL", () => {
  beforeAll(async () => {
    await db.exec(ESQUEMA);
    const sql = await readFile(new URL("../../supabase/sql/conectcon-condominios-canais-envio.sql", import.meta.url), "utf8");
    await db.exec(sql);
    await db.exec(sql); // rodar de novo não duplica nada
  }, 30000);
  afterAll(() => db.close());

  it("a ordem é condomínio, administradora e empresa que cadastrou", async () => {
    const c = await cadeia(4);
    expect(c.map((e) => [e.papel, e.nome])).toEqual([["condominio", "Condomínio Sol"], ["administradora", "GK"], ["empresa", "ConectCon"]]);
    expect(c.every((e) => !e.tem_email && !e.tem_whatsapp)).toBe(true);
  });

  it("a administradora gravada só no cadastro de parceiros vem antes da empresa e substitui a antiga", async () => {
    // Condomínio Lua: cadastrado pela Zipp, sem administradora na empresa; a gestão vinculou a GK em Gestão & Terceiros.
    expect((await cadeia(5)).map((e) => e.nome)).toEqual(["Condomínio Lua", "Zipp"]);
    await db.exec(`INSERT INTO parceiros(id, empresa_id, administradora_id) VALUES ('${id(5)}','${id(3)}','${id(2)}')`);
    expect((await cadeia(5)).map((e) => [e.papel, e.nome])).toEqual([["condominio", "Condomínio Lua"], ["administradora", "GK"], ["empresa", "Zipp"]]);
    expect((await cadeia(4)).map((e) => e.nome)).toEqual(["Condomínio Sol", "GK", "ConectCon"]); // sem linha em parceiros nada muda
    await db.exec(`DELETE FROM parceiros`);
  });

  it("WhatsApp desligado, sem credenciais ou do chat do site não conta como conectado", async () => {
    await db.exec(`INSERT INTO empresas_instancias(empresa_id,tipo,instance_id,token,status) VALUES
      ('${id(4)}','whatsapp','i1','t1',false),('${id(4)}','chat','i2','t2',true),('${id(4)}','whatsapp',null,'t3',true),('${id(1)}','whatsapp','i4','t4',true)`);
    const c = await cadeia(4);
    expect(c.map((e) => e.tem_whatsapp)).toEqual([false, false, true]);
    await db.exec(`INSERT INTO empresas_instancias(empresa_id,tipo,instance_id,token) VALUES ('${id(4)}','whatsapp','i5','t5')`);
    expect((await cadeia(4))[0]?.tem_whatsapp).toBe(true);
  });

  it("e-mail só conta com servidor, usuário e senha; o canal do sistema tem preferência", async () => {
    await db.exec(`INSERT INTO empresas_email_canais(id,empresa_id,nome,finalidades,padrao,smtp_host,smtp_usuario) VALUES
      ('${id(701)}','${id(2)}','Sem senha','{sistema}',true,'smtp.x','u'),
      ('${id(702)}','${id(2)}','Comercial','{comercial}',true,'smtp.x','u'),
      ('${id(703)}','${id(2)}','Sistema','{sistema}',false,'smtp.x','u');
      INSERT INTO empresas_email_canais_segredos(canal_id,smtp_senha) VALUES ('${id(702)}','s'),('${id(703)}','s');
      INSERT INTO empresas_email_config(empresa_id,smtp_host,smtp_usuario) VALUES ('${id(4)}','smtp.cond','sindico');`);
    let c = await cadeia(4);
    expect(c[0]?.tem_email).toBe(false); // configuração própria ainda sem senha
    expect(c[1]).toMatchObject({ tem_email: true, email_canal_id: id(703) });
    await db.exec(`INSERT INTO empresas_email_segredos(empresa_id,smtp_senha) VALUES ('${id(4)}','s')`);
    c = await cadeia(4);
    expect(c[0]).toMatchObject({ tem_email: true, email_canal_id: null });
  });

  it("só a gestão vê e configura os canais; o morador do condomínio não", async () => {
    await sessao({ uid: 106, emp: 4 });
    expect(await bool("SELECT canal_envio_pode_gerir($1) v", [id(4)])).toBe(false);
    await expect(db.query("SELECT cond_canais_envio($1)", [id(4)])).rejects.toThrow("Sem permissão para este condomínio");
    await sessao({ uid: 107, emp: 4, gestor: 4 });
    expect(await bool("SELECT canal_envio_pode_gerir($1) v", [id(4)])).toBe(true);
    const tela = (await db.query<{ v: Elo[] }>("SELECT cond_canais_envio($1) v", [id(4)])).rows[0]?.v ?? [];
    expect(tela).toHaveLength(3);
    expect(tela.some((e) => "email_canal_id" in e)).toBe(false);
    await sessao({ uid: 101, emp: 1 });
    expect(await bool("SELECT canal_envio_pode_gerir($1) v", [id(1)])).toBe(true); // equipe da própria empresa
    expect(await bool("SELECT canal_envio_pode_gerir($1) v", [id(3)])).toBe(false); // empresa de terceiros
  });

  it("a regra de acesso vale na gravação do e-mail", async () => {
    await sessao({ uid: 106, emp: 4 });
    await db.exec("SET ROLE authenticated");
    try {
      await expect(db.query("UPDATE empresas_email_config SET smtp_host='smtp.invasor' WHERE empresa_id=$1 RETURNING 1", [id(4)])).resolves.toMatchObject({ rows: [] });
      await expect(db.query("INSERT INTO empresas_email_canais(empresa_id,nome) VALUES ($1,'Invasor')", [id(4)])).rejects.toThrow(/row-level security/);
      await expect(db.query("SELECT empresa_email_salvar_senha($1,'x')", [id(4)])).rejects.toThrow("Sem permissão para esta empresa");
    } finally { await db.exec("RESET ROLE"); }
    await sessao({ uid: 107, emp: 4, gestor: 4 });
    await db.exec("SET ROLE authenticated");
    try {
      await db.query("INSERT INTO empresas_email_canais(empresa_id,nome) VALUES ($1,'Portaria')", [id(4)]);
      await db.query("SELECT empresa_email_salvar_senha($1,'nova')", [id(4)]);
    } finally { await db.exec("RESET ROLE"); }
    expect((await db.query<{ v: string }>("SELECT smtp_senha v FROM empresas_email_segredos WHERE empresa_id=$1", [id(4)])).rows[0]?.v).toBe("nova");
    expect((await db.query<{ v: string }>("SELECT smtp_host v FROM empresas_email_config WHERE empresa_id=$1", [id(4)])).rows[0]?.v).toBe("smtp.cond");
  });

  it("o link de acesso usa o contato salvo e só para quem a gestão alcança", async () => {
    const ctx = (u: number, c: number) => db.query<{ v: Record<string, string | null> }>("SELECT cond_link_acesso_contexto($1,$2) v", [id(u), id(c)]);
    await sessao({ uid: 107, emp: 4, gestor: 4 });
    expect((await ctx(106, 4)).rows[0]?.v).toEqual({ nome: "Rui Morador", email: "rui@x", celular: "(11) 98888-0002" });
    await expect(ctx(108, 4)).rejects.toThrow("Sem permissão para este morador"); // pessoa de outro condomínio
    await expect(ctx(108, 5)).rejects.toThrow("Sem permissão para este condomínio"); // condomínio que ela não gere
    await expect(ctx(109, 4)).rejects.toThrow("Usuários administrativos"); // login administrativo não é gerido pela unidade
    await expect(ctx(110, 4)).rejects.toThrow("Libere o acesso");
    await sessao({ uid: 106, emp: 4 }); // morador comum
    await expect(ctx(107, 4)).rejects.toThrow("Sem permissão para este condomínio"); // não dispara link de vizinho
    await sessao({ uid: null });
    await expect(ctx(106, 4)).rejects.toThrow("Não autenticado");
    await sessao({ uid: 101, emp: 1, master: true });
    expect((await ctx(109, 4)).rows[0]?.v?.["email"]).toBe("bia@x");
  });
});
