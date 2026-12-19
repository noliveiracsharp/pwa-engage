import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { describe,it,expect,beforeAll,afterAll } from 'vitest';
const db=new PGlite();
const sql=readFileSync('supabase/sql/conectcon-consultas-sem-asterisco.sql','utf8');
async function asUser(empresa:string,query:string){await db.exec(`SET ROLE authenticated; SELECT set_config('test.empresa','${empresa}',false); SELECT set_config('test.uid','00000000-0000-0000-0000-000000000001',false);`);try{return (await db.query<any>(query)).rows;}finally{await db.exec('RESET ROLE');}}
describe('instalação conserva RLS e consultas existentes',()=>{
 beforeAll(async()=>{await db.exec(`CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role;CREATE SCHEMA auth;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT nullif(current_setting('test.uid',true),'')::uuid$$;
 CREATE TABLE documentos_oficiais(id int,empresa_id text,titulo text);INSERT INTO documentos_oficiais VALUES(1,'A','Visível'),(2,'B','Privado');
 ALTER TABLE documentos_oficiais ENABLE ROW LEVEL SECURITY;CREATE POLICY empresa ON documentos_oficiais USING(empresa_id=current_setting('test.empresa',true));
 CREATE TABLE sem_rls(id int);CREATE TABLE existente(id int);ALTER TABLE existente ENABLE ROW LEVEL SECURITY;
 CREATE FUNCTION fn_lista_existente() RETURNS SETOF existente LANGUAGE sql AS $$SELECT e.id FROM existente e WHERE false$$;
 CREATE TABLE cond_albuns(id uuid,condominio_id uuid,empresa_id text,titulo text,data_evento date);
 CREATE TABLE cond_album_fotos(id uuid,album_id uuid,empresa_id text,ordem int,created_at timestamptz);
 CREATE TABLE cond_foto_reacoes(id int,foto_id uuid,empresa_id text,tipo text,usuario_id uuid);
 CREATE TABLE cond_foto_comentarios(id int,foto_id uuid,empresa_id text);
 GRANT USAGE ON SCHEMA public,auth TO authenticated,anon;GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
 INSERT INTO cond_albuns VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010','A','Festa','2026-12-19');
 INSERT INTO cond_album_fotos VALUES('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','A',1,now());
 INSERT INTO cond_foto_reacoes VALUES(1,'00000000-0000-0000-0000-000000000002','A','curti','00000000-0000-0000-0000-000000000001');
 INSERT INTO cond_foto_comentarios VALUES(1,'00000000-0000-0000-0000-000000000002','A');`);
 for(const t of ['cond_albuns','cond_album_fotos','cond_foto_reacoes','cond_foto_comentarios'])await db.exec(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;CREATE POLICY empresa ON ${t} USING(empresa_id=current_setting('test.empresa',true));`);
 await db.exec(sql);await db.exec(sql);
 },30000);
 afterAll(()=>db.close());
 it('lista só a empresa autorizada',async()=>{expect(await asUser('A','SELECT id,titulo FROM fn_lista_documentos_oficiais()')).toEqual([{id:1,titulo:'Visível'}]);});
 it('filtro forjado não passa pela RLS',async()=>{expect(await asUser('A',"SELECT id FROM fn_lista_documentos_oficiais() WHERE empresa_id='B'")).toEqual([]);});
 it('não instala sobre tabela sem RLS nem sobrescreve procedure existente',async()=>{const r=await db.query<any>(`SELECT to_regprocedure('fn_lista_sem_rls()') AS faltante, pg_get_functiondef('fn_lista_existente()'::regprocedure) AS definicao`);expect(r.rows[0].faltante).toBeNull();expect(r.rows[0].definicao).toContain('WHERE false');});
 it('anon não recebe execução',async()=>{await db.exec('SET ROLE anon');try{await expect(db.query('SELECT id FROM fn_lista_documentos_oficiais()')).rejects.toThrow(/permission denied/);}finally{await db.exec('RESET ROLE');}});
 it('sem sessão retorna vazio mesmo com papel autenticado',async()=>{await db.exec(`SET ROLE authenticated;SELECT set_config('test.uid','',false);`);try{expect((await db.query('SELECT id FROM fn_lista_documentos_oficiais()')).rows).toEqual([]);}finally{await db.exec('RESET ROLE');}});
 it('galeria mantém contagem, reações e comentários da própria empresa',async()=>{const a=await asUser('A',`SELECT fn_galeria_albuns_lista('00000000-0000-0000-0000-000000000010') AS dados`);expect(a[0].dados[0].cond_album_fotos).toEqual([{count:1}]);const f=await asUser('A',`SELECT fn_galeria_fotos_lista('00000000-0000-0000-0000-000000000001') AS dados`);expect(f[0].dados[0].cond_foto_comentarios).toEqual([{count:1}]);expect(f[0].dados[0].cond_foto_reacoes[0].tipo).toBe('curti');});
 it('preserva galeria personalizada ao reaplicar',async()=>{
  const original=(await db.query<any>("SELECT pg_get_functiondef('fn_galeria_albuns_lista(uuid)'::regprocedure) AS d")).rows[0].d;
  try {
   await db.exec("CREATE OR REPLACE FUNCTION fn_galeria_albuns_lista(p_condominio_id uuid) RETURNS jsonb LANGUAGE sql AS $$SELECT '[{\"customizado\":true}]'::jsonb$$");
   await db.exec(sql);
   const r=await db.query<any>("SELECT fn_galeria_albuns_lista(NULL) AS d");expect(r.rows[0].d).toEqual([{customizado:true}]);
  } finally {await db.exec(original);}
 });
 it('galeria de outra empresa fica vazia',async()=>{const a=await asUser('B',`SELECT fn_galeria_albuns_lista('00000000-0000-0000-0000-000000000010') AS dados`);expect(a[0].dados).toEqual([]);const f=await asUser('B',`SELECT fn_galeria_fotos_lista('00000000-0000-0000-0000-000000000001') AS dados`);expect(f[0].dados).toEqual([]);});
});
