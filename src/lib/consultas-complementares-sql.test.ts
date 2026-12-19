import {PGlite} from '@electric-sql/pglite';import {readFileSync} from 'node:fs';import {describe,it,expect,beforeAll,afterAll} from 'vitest';
const db=new PGlite();describe('versão e marca do projeto sem leitura direta',()=>{
 beforeAll(async()=>{await db.exec(`CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role;CREATE SCHEMA auth;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT nullif(current_setting('test.uid',true),'')::uuid$$;
 CREATE TABLE empresas(id uuid,nome text,logo text,segredo text);CREATE TABLE projetos(id uuid,empresa_id uuid,token_compartilhamento text);
 INSERT INTO empresas VALUES('00000000-0000-0000-0000-000000000001','Empresa','logo.png','privado');INSERT INTO projetos VALUES('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000001','token-projeto-teste');
 CREATE TABLE sistema_versoes(versao text,is_atual bool,major int,minor int,patch int);INSERT INTO sistema_versoes VALUES('1.2.3',true,1,2,3);
 GRANT USAGE ON SCHEMA public,auth TO authenticated,anon;GRANT SELECT ON sistema_versoes TO authenticated;
 CREATE VIEW perfil_kanban AS SELECT 1 AS perfil_id;GRANT SELECT ON perfil_kanban TO authenticated;`);
 const a=readFileSync('supabase/sql/conectcon-consultas-sem-asterisco-v2.sql','utf8');await db.exec(a);await db.exec(a);
 const b=readFileSync('supabase/sql/conectcon-consultas-sdr-v2.sql','utf8');await db.exec(b);await db.exec(b);
 },30000);afterAll(()=>db.close());
 it('token correto lê somente dados institucionais sem segredo',async()=>{await db.exec('SET ROLE anon');try{const r=await db.query<any>("SELECT compartilhado_empresa('token-projeto-teste') AS e");expect(r.rows[0].e.nome).toBe('Empresa');expect(r.rows[0].e).not.toHaveProperty('segredo');}finally{await db.exec('RESET ROLE');}});
 it('token vazio ou errado não lê empresa',async()=>{expect((await db.query<any>("SELECT compartilhado_empresa('errado') AS e")).rows[0].e).toBeNull();expect((await db.query<any>("SELECT compartilhado_empresa('') AS e")).rows[0].e).toBeNull();});
 it('versão usa sessão sem dar acesso anônimo',async()=>{await db.exec("SET ROLE authenticated;SELECT set_config('test.uid','00000000-0000-0000-0000-000000000001',false)");try{expect((await db.query<any>('SELECT fn_sistema_versao_atual() AS v')).rows[0].v).toBe('1.2.3');}finally{await db.exec('RESET ROLE');}await db.exec('SET ROLE anon');try{await expect(db.query('SELECT fn_sistema_versao_atual()')).rejects.toThrow(/permission denied/);}finally{await db.exec('RESET ROLE');}});
 it('views nominais mantêm grants do usuário e bloqueiam execução anônima',async()=>{await db.exec('SET ROLE authenticated');try{expect((await db.query<any>('SELECT perfil_id FROM fn_lista_perfil_kanban()')).rows).toEqual([{perfil_id:1}]);}finally{await db.exec('RESET ROLE');}await db.exec('SET ROLE anon');try{await expect(db.query('SELECT perfil_id FROM fn_lista_perfil_kanban()')).rejects.toThrow(/permission denied/);}finally{await db.exec('RESET ROLE');}});
});
