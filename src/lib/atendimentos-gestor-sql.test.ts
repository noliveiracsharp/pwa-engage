import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12,"0")}`;
async function como<T>(u: number, q: string) {
  await db.exec(`RESET ROLE; SELECT set_config('test.uid','${id(u)}',false); SET ROLE authenticated;`);
  try { return (await db.query<T>(q)).rows; } finally { await db.exec("RESET ROLE"); }
}
const painel = async (u: number, empresa=1) => (await como<{j: {id: string}[]}>(u,`SELECT fn_atendimentos_painel_v2('${id(empresa)}') j`))[0]?.j.map(a=>a.id).sort();
const script=readFileSync("supabase/sql/conectcon-perfil-gestor-atendimentos.sql","utf8");
describe("Atendimentos: escopo no PostgreSQL", () => {
  beforeAll(async () => {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT nullif(current_setting('test.uid',true),'')::uuid$$;
      CREATE TABLE usuarios(id uuid PRIMARY KEY, empresa_id uuid, perfil_id uuid, nome text);
      INSERT INTO usuarios VALUES ('${id(100)}','${id(1)}','${id(10)}','Ana'),('${id(101)}','${id(1)}','${id(11)}','Beto'),('${id(102)}','${id(1)}','${id(12)}','Gestor'),('${id(103)}','${id(1)}','${id(13)}','Master'),('${id(104)}','${id(2)}','${id(10)}','Outra');
      CREATE FUNCTION app_meu_usuario_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT auth.uid()$$;
      CREATE FUNCTION app_is_master() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT auth.uid()='${id(103)}'::uuid$$;
      CREATE FUNCTION app_ve_tudo() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT auth.uid() IN ('${id(102)}'::uuid,'${id(103)}'::uuid)$$;
      CREATE FUNCTION app_usuario_empresa_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT empresa_id FROM usuarios WHERE id=auth.uid()$$;
      CREATE TABLE pessoas(id uuid PRIMARY KEY, empresa_id uuid, nome text, telefone text);
      CREATE TABLE atendimentos(id uuid PRIMARY KEY,empresa_id uuid,pessoas_id uuid,usuario_responsavel_id uuid,kanban_nome_id uuid,kanban_etapa_id uuid,protocolo text,modo_atendimento text,encerrado_em timestamptz,created_at timestamptz DEFAULT now());
      CREATE TABLE atendimentos_mensagem(id uuid DEFAULT gen_random_uuid(),atendimento_id uuid,mensagem text,oculta_para_atendente boolean,created_at timestamptz);
      CREATE TABLE atendimentos_etiqueta(atendimento_id uuid,etiqueta_id uuid);
      CREATE TABLE atendimentos_participantes(atendimento_id uuid,usuario_id uuid);
      CREATE TABLE atendimentos_mensagem_original(atendimento_id uuid,texto text);
      CREATE TABLE empresas_instancias(id uuid,empresa_id uuid,nome text);
      CREATE TABLE kanban_nome(id uuid PRIMARY KEY,empresa_id uuid,nome text);
      CREATE TABLE kanban_etapas(id uuid,kanban_nome_id uuid,is_default_encerrado boolean);
      CREATE TABLE etiquetas(id uuid,empresa_id uuid,nome text);
      CREATE TABLE empresas_notasrapidas(id uuid,empresa_id uuid,texto text);
      CREATE TABLE perfil_kanban(kanban_nome_id uuid,perfil_id uuid);
      INSERT INTO perfil_kanban VALUES ('${id(32)}','${id(11)}');
      INSERT INTO atendimentos VALUES
        ('${id(201)}','${id(1)}',NULL,'${id(100)}','${id(31)}',NULL,'minha','Humano',NULL,now()),
        ('${id(202)}','${id(1)}',NULL,'${id(101)}','${id(31)}',NULL,'colega','Humano',NULL,now()),
        ('${id(203)}','${id(1)}',NULL,NULL,'${id(31)}',NULL,'fila','Humano',NULL,now()),
        ('${id(204)}','${id(1)}',NULL,NULL,'${id(32)}',NULL,'fila-proibida','Humano',NULL,now()),
        ('${id(205)}','${id(1)}',NULL,'${id(101)}','${id(32)}',NULL,'participacao','Humano',NULL,now()),
        ('${id(206)}','${id(2)}',NULL,NULL,'${id(31)}',NULL,'outra','Humano',NULL,now()),
        ('${id(207)}','${id(1)}',NULL,'${id(100)}','${id(31)}',NULL,'encerrada','Humano',now(),now());
      INSERT INTO atendimentos_participantes VALUES ('${id(205)}','${id(100)}');
      INSERT INTO atendimentos_mensagem(atendimento_id,mensagem,created_at) VALUES ('${id(201)}','minha',now()),('${id(202)}','privada',now());
      INSERT INTO atendimentos_mensagem_original VALUES ('${id(202)}','original privado');
      GRANT USAGE ON SCHEMA public,auth TO authenticated,service_role;
      GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO authenticated,service_role;
      ALTER TABLE atendimentos ENABLE ROW LEVEL SECURITY;
      CREATE POLICY empresa ON atendimentos TO authenticated USING (empresa_id=app_usuario_empresa_id() OR app_is_master()) WITH CHECK(empresa_id=app_usuario_empresa_id() OR app_is_master());
      ALTER TABLE atendimentos_mensagem ENABLE ROW LEVEL SECURITY;
      CREATE POLICY atual ON atendimentos_mensagem TO authenticated USING (true) WITH CHECK(true);
      ALTER TABLE atendimentos_participantes ENABLE ROW LEVEL SECURITY;
      CREATE POLICY atual ON atendimentos_participantes TO authenticated USING (true) WITH CHECK(true);
      ALTER TABLE atendimentos_etiqueta ENABLE ROW LEVEL SECURITY;
      CREATE POLICY atual ON atendimentos_etiqueta TO authenticated USING (true) WITH CHECK(true);
      ALTER TABLE atendimentos_mensagem_original ENABLE ROW LEVEL SECURITY;
      CREATE POLICY atual ON atendimentos_mensagem_original TO authenticated USING (true) WITH CHECK(true);
      CREATE FUNCTION excluir_atendimento(p_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$BEGIN DELETE FROM atendimentos WHERE id=p_id; END$$;
    `);
    await db.exec(readFileSync("supabase/sql/conectcon-atendimentos-tela-procedures.sql","utf8"));
    await db.exec(readFileSync("supabase/sql/conectcon-atendimentos-ativos-busca.sql","utf8"));
    const selo = readFileSync("supabase/sql/conectcon-performance-apoio-globais.sql","utf8");
    await db.exec(selo.slice(selo.indexOf("create or replace function public.fn_atendimentos_selo"), selo.indexOf("-- 3) Índices")));
    await db.exec(script); await db.exec(script);
  },30000);
  afterAll(()=>db.close());
  it("atendente só vê suas conversas, participação e fila permitida",async()=>{
    expect(await painel(100)).toEqual([id(201),id(203),id(205)]);
  });
  it("gestor vê toda a equipe da própria empresa, Master troca empresa",async()=>{
    expect(await painel(102)).toEqual([201,202,203,204,205].map(id));
    expect(await painel(103,2)).toEqual([id(206)]);
  });
  it("pedido de outra empresa não amplia o acesso do atendente",async()=>{
    expect(await painel(100,2)).toEqual([id(201),id(203),id(205)]);
  });
  it("selo conta só filas permitidas para o atendente e todas para o gestor", async()=>{
    expect(await como(100,`SELECT fn_atendimentos_selo('${id(1)}') n`)).toEqual([{n:1}]);
    expect(await como(102,`SELECT fn_atendimentos_selo('${id(1)}') n`)).toEqual([{n:2}]);
  });
  it("mensagens e originais privados são inacessíveis pelo ID",async()=>{
    expect(await como(100,`SELECT mensagem FROM atendimentos_mensagem WHERE atendimento_id='${id(202)}'`)).toEqual([]);
    expect(await como(100,"SELECT texto FROM atendimentos_mensagem_original")).toEqual([]);
    expect(await como(100,`SELECT mensagem FROM atendimentos_mensagem WHERE atendimento_id='${id(201)}'`)).toEqual([{mensagem:"minha"}]);
  });
  it("não permite incluir-se como participante da conversa privada",async()=>{
    await expect(como(100,`INSERT INTO atendimentos_participantes VALUES ('${id(202)}','${id(100)}')`)).rejects.toThrow(/row-level security/);
  });
  it("busca Todos não contorna a regra e Histórico aceita só linhas visíveis",async()=>{
    const r=await como<{j: {id:string}}>(100,`SELECT fn_atendimentos_buscar('${id(1)}') j`);
    expect(r.map(x=>x.j.id).sort()).toEqual([201,203,205,207].map(id));
    const colega=await como<{j:{id:string}}>(100,`SELECT fn_atendimentos_buscar('${id(1)}',null,null,null,false,'${id(101)}') j`);
    expect(colega.map(x=>x.j.id)).toEqual([id(205)]);
  });
  it("não altera nem exclui chamada privada, mas mantém alteração própria",async()=>{
    expect(await como(100,`UPDATE atendimentos SET protocolo='invadido' WHERE id='${id(202)}' RETURNING id`)).toEqual([]);
    await expect(como(100,`SELECT excluir_atendimento('${id(202)}')`)).rejects.toThrow(/Sem acesso/);
    expect(await como(100,`UPDATE atendimentos SET protocolo='atualizado' WHERE id='${id(201)}' RETURNING protocolo`)).toEqual([{protocolo:"atualizado"}]);
  });
  it("transferência preserva participação antes de mudar para departamento proibido",async()=>{
    await como(100,`INSERT INTO atendimentos_participantes VALUES ('${id(201)}','${id(100)}')`);
    expect(await como(100,`UPDATE atendimentos SET kanban_nome_id='${id(32)}',usuario_responsavel_id=NULL WHERE id='${id(201)}' RETURNING id`)).toEqual([{id:id(201)}]);
    expect(await painel(100)).toContain(id(201));
  });
  it("transferência para outro atendente mantém acesso de quem transferiu",async()=>{
    expect(await como(100,`UPDATE atendimentos SET usuario_responsavel_id='${id(101)}' WHERE id='${id(201)}' RETURNING id`)).toEqual([{id:id(201)}]);
    expect(await painel(100)).toContain(id(201));
  });
  it("automação service_role continua sem o filtro do atendente",async()=>{
    await db.exec("SET ROLE service_role");
    try { expect((await db.query<{n:number}>("SELECT count(*)::int n FROM atendimentos")).rows[0]?.n).toBe(7); }
    finally { await db.exec("RESET ROLE"); }
  });
  it("anon não pode chamar os predicados de acesso",async()=>{
    await db.exec("SET ROLE anon");
    try { await expect(db.query(`SELECT app_atendimento_visivel('${id(201)}')`)).rejects.toThrow(/permission denied/); }
    finally { await db.exec("RESET ROLE"); }
  });
});
