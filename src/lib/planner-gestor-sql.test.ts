import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12,"0")}`;
async function como<T>(u: number, q: string) {
  await db.exec(`RESET ROLE; SELECT set_config('test.uid','${id(u)}',false); SET ROLE authenticated;`);
  try { return (await db.query<T>(q)).rows; } finally { await db.exec("RESET ROLE"); }
}
const rpc = async (u: number, fn: string) => (await como<{ j: unknown }>(u,`SELECT ${fn} j`))[0]?.j;
const ids = async (u: number,t: string) => (await como<{ id: string }>(u,`SELECT id FROM ${t} ORDER BY id`)).map((r)=>r.id);
describe("Planner: visão do colaborador, gestão e isolamento",()=>{
  beforeAll(async()=>{
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT nullif(current_setting('test.uid',true),'')::uuid$$;
      CREATE TABLE usuarios(id uuid PRIMARY KEY, empresa_id uuid, nome text);
      INSERT INTO usuarios VALUES ('${id(100)}','${id(1)}','Ana'),('${id(101)}','${id(1)}','Beto'),('${id(102)}','${id(1)}','Gestora'),('${id(103)}','${id(1)}','Master'),('${id(104)}','${id(2)}','Outra');
      CREATE FUNCTION app_meu_usuario_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT auth.uid()$$;
      CREATE FUNCTION app_is_master() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT auth.uid()='${id(103)}'::uuid$$;
      CREATE FUNCTION app_ve_tudo() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT auth.uid() IS NULL OR auth.uid() IN ('${id(102)}'::uuid,'${id(103)}'::uuid)$$;
      CREATE FUNCTION app_usuario_empresa_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT empresa_id FROM usuarios WHERE id=auth.uid()$$;
      CREATE TABLE tarefas_usuarios(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),empresa_id uuid,criado_por uuid,responsavel_id uuid,titulo text,created_at timestamptz DEFAULT now());
      CREATE TABLE reunioes(id uuid PRIMARY KEY,empresa_id uuid,criado_por uuid,participantes uuid[] DEFAULT '{}',inicio timestamptz DEFAULT now(),titulo text);
      CREATE TABLE planner_expediente(usuario_id uuid PRIMARY KEY,empresa_id uuid,dias int[]);
      CREATE TABLE planner_bloqueios(id uuid PRIMARY KEY,empresa_id uuid,usuario_id uuid,inicio timestamptz);
      CREATE TABLE projetos(id uuid PRIMARY KEY,empresa_id uuid,nome text);
      CREATE TABLE projetos_tarefas(id uuid PRIMARY KEY,empresa_id uuid,projeto_id uuid,criado_por uuid,responsaveis uuid[]);
      CREATE FUNCTION app_tarefas_visiveis() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT id FROM projetos_tarefas WHERE criado_por=auth.uid() OR responsaveis @> ARRAY[auth.uid()]$$;
      INSERT INTO tarefas_usuarios VALUES ('${id(201)}','${id(1)}','${id(100)}','${id(100)}','pessoal',now()),
        ('${id(202)}','${id(1)}','${id(101)}','${id(101)}','do Beto',now()),('${id(203)}','${id(1)}','${id(100)}','${id(101)}','delegada ao Beto',now()),
        ('${id(204)}','${id(1)}','${id(101)}','${id(100)}','recebida',now()),('${id(205)}','${id(2)}','${id(104)}','${id(104)}','outra empresa',now());
      INSERT INTO reunioes VALUES ('${id(301)}','${id(1)}','${id(100)}','{}',now(),'minha'),
        ('${id(302)}','${id(1)}','${id(101)}','{}',now(),'do Beto'),('${id(303)}','${id(1)}','${id(101)}',ARRAY['${id(100)}'::uuid],now(),'convite recebido'),
        ('${id(304)}','${id(2)}','${id(104)}','{}',now(),'outra');
      INSERT INTO planner_expediente VALUES ('${id(100)}','${id(1)}','{1,2,3}'),('${id(101)}','${id(1)}','{1,2,3}'),('${id(104)}','${id(2)}','{1,2}');
      INSERT INTO planner_bloqueios VALUES ('${id(401)}','${id(1)}','${id(100)}',now()),('${id(402)}','${id(1)}','${id(101)}',now()),('${id(403)}','${id(2)}','${id(104)}',now());
      INSERT INTO projetos VALUES ('${id(500)}','${id(1)}','Implantação');
      INSERT INTO projetos_tarefas VALUES ('${id(501)}','${id(1)}','${id(500)}',NULL,ARRAY['${id(100)}'::uuid]),('${id(502)}','${id(1)}','${id(500)}',NULL,ARRAY['${id(101)}'::uuid]);
      GRANT USAGE ON SCHEMA public,auth TO authenticated,anon,service_role;
      GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO authenticated,service_role;
    `);
    for(const t of ["tarefas_usuarios","reunioes","planner_expediente","planner_bloqueios"]){
      await db.exec(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;
        CREATE POLICY empresa ON ${t} FOR ALL TO authenticated USING (app_is_master() OR empresa_id=app_usuario_empresa_id()) WITH CHECK (app_is_master() OR empresa_id=app_usuario_empresa_id());`);
    }
    const script=readFileSync("supabase/sql/conectcon-perfil-gestor-planner.sql","utf8");
    await db.exec(script); await db.exec(script);
  },30000);
  afterAll(()=>db.close());
  it("colaborador vê tarefas pessoais, recebidas e delegadas, nunca as alheias",async()=>{
    expect(await ids(100,"tarefas_usuarios")).toEqual([201,203,204].map(id));
    const r=await rpc(100,`fn_planner_tarefas('${id(1)}','${id(100)}')`) as {id:string}[];
    expect(r.map(x=>x.id).sort()).toEqual([201,203,204].map(id));
  });
  it("ID conhecido não abre tarefa alheia",async()=>{
    expect(await rpc(100,`fn_planner_tarefa('${id(202)}')`)).toBeNull();
    expect(await rpc(100,`fn_planner_tarefas('${id(1)}','${id(100)}','${id(202)}')`)).toEqual([]);
    expect(await como(100,`UPDATE tarefas_usuarios SET titulo='invasão' WHERE id='${id(202)}' RETURNING id`)).toEqual([]);
  });
  it("delegação continua permitida e visível para criador e responsável",async()=>{
    const r=await como<{id:string}>(100,`INSERT INTO tarefas_usuarios(empresa_id,criado_por,responsavel_id,titulo) VALUES ('${id(1)}','${id(100)}','${id(101)}','delegação') RETURNING id`);
    expect(await ids(100,"tarefas_usuarios")).toContain(r[0]!.id); expect(await ids(101,"tarefas_usuarios")).toContain(r[0]!.id);
  });
  it("convite recebido permanece no calendário sem dar edição da reunião",async()=>{
    expect(await ids(100,"reunioes")).toEqual([id(301),id(303)]);
    expect(await como(100,`UPDATE reunioes SET titulo='não' WHERE id='${id(303)}' RETURNING id`)).toEqual([]);
    expect(await como(102,`UPDATE reunioes SET titulo='não' WHERE id='${id(303)}' RETURNING id`)).toEqual([]);
  });
  it("criador continua editando a reunião",async()=>{
    expect(await como(100,`UPDATE reunioes SET titulo='editada' WHERE id='${id(301)}' RETURNING id`)).toEqual([{id:id(301)}]);
  });
  it("agendas de colegas ficam ocultas inclusive se o navegador envia IDs antigos",async()=>{
    const r=await rpc(100,`fn_planner_agenda('${id(1)}',ARRAY['${id(100)}'::uuid,'${id(101)}'::uuid])`) as {bloqueios:{id:string}[],expedientes:{usuario_id:string}[],reunioes:{id:string}[]};
    expect(r.bloqueios.map(x=>x.id)).toEqual([id(401)]);
    expect(r.expedientes.map(x=>x.usuario_id)).toEqual([id(100)]);
    expect(r.reunioes.map(x=>x.id).sort()).toEqual([id(301),id(303)]);
    expect(await ids(100,"planner_bloqueios")).toEqual([id(401)]);
  });
  it("gestor abre e sobrepõe agendas da equipe sem dados de outra empresa",async()=>{
    const r=await rpc(102,`fn_planner_agenda('${id(1)}',ARRAY['${id(100)}'::uuid,'${id(101)}'::uuid,'${id(104)}'::uuid])`) as {bloqueios:{id:string}[]};
    expect(r.bloqueios.map(x=>x.id).sort()).toEqual([id(401),id(402)]);
    expect(await ids(102,"reunioes")).toEqual([301,302,303].map(id));
  });
  it("colaborador não consulta o Planner do colega, gestor consulta",async()=>{
    const fn=`fn_planner_itens('${id(1)}','${id(101)}')`;
    expect(await rpc(100,fn)).toEqual({tarefas:[],projetos:[],nomes:[]});
    const r=await rpc(102,fn) as {tarefas:{id:string}[]};expect(r.tarefas.map(x=>x.id)).toContain(id(202));
  });
  it("tarefas de projeto mantêm responsável e nome do projeto sem vazar tarefas alheias",async()=>{
    const r=await rpc(100,`fn_planner_itens('${id(1)}','${id(100)}')`) as {projetos:{id:string}[],nomes:{nome:string}[]};
    expect(r.projetos.map(x=>x.id)).toEqual([id(501)]);expect(r.nomes).toEqual([{id:id(500),nome:"Implantação"}]);
  });
  it("empresa forjada é recusada, inclusive para gestor",async()=>{
    for(const u of [100,102])await expect(rpc(u,`fn_planner_agenda('${id(2)}')`)).rejects.toThrow(/Empresa não autorizada/);
  });
  it("Master troca de empresa e gestor lê o detalhe da equipe",async()=>{
    const r=await rpc(103,`fn_planner_agenda('${id(2)}')`) as {reunioes:{id:string}[]};expect(r.reunioes.map(x=>x.id)).toEqual([id(304)]);
    expect(await rpc(102,`fn_planner_tarefa('${id(202)}')`)).toMatchObject({id:id(202)});
  });
  it("anônimo não executa procedures privadas",async()=>{
    await db.exec("SET ROLE anon");try{await expect(db.query(`SELECT fn_planner_agenda('${id(1)}')`)).rejects.toThrow(/permission denied/);}finally{await db.exec("RESET ROLE");}
  });
});
