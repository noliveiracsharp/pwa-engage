import {PGlite} from '@electric-sql/pglite';import {readFileSync} from 'node:fs';import {describe,it,expect,beforeAll,afterAll} from 'vitest';
const db=new PGlite();const id=(n:number)=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
async function user(u:number,empresa=1,lead=10){await db.exec(`RESET ROLE;SELECT set_config('test.uid','${id(u)}',false);SET ROLE authenticated;`);try{return (await db.query<any>(`SELECT sdr_email_contexto('${id(lead)}','${id(empresa)}') AS l`)).rows[0].l;}finally{await db.exec('RESET ROLE');}}
describe('envio SDR só após confirmar responsável ou gestão',()=>{
 beforeAll(async()=>{await db.exec(`CREATE ROLE authenticated;CREATE ROLE anon;CREATE SCHEMA auth;GRANT USAGE ON SCHEMA public,auth TO authenticated,anon;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT nullif(current_setting('test.uid',true),'')::uuid$$;
 CREATE FUNCTION app_is_master() RETURNS bool LANGUAGE sql AS $$SELECT auth.uid()='${id(4)}'::uuid$$;
 CREATE FUNCTION app_ve_tudo() RETURNS bool LANGUAGE sql AS $$SELECT auth.uid() IN('${id(3)}'::uuid,'${id(4)}'::uuid)$$;
 CREATE FUNCTION app_meu_usuario_id() RETURNS uuid LANGUAGE sql AS $$SELECT auth.uid()$$;
 CREATE FUNCTION app_usuario_empresa_id() RETURNS uuid LANGUAGE sql AS $$SELECT '${id(1)}'::uuid$$;
 CREATE TABLE sdr_leads(id uuid,empresa_id uuid,responsavel_id uuid,email text);GRANT SELECT ON sdr_leads TO authenticated;
 INSERT INTO sdr_leads VALUES('${id(10)}','${id(1)}','${id(1)}','proprio@example.test'),('${id(11)}','${id(1)}','${id(2)}','colega@example.test'),('${id(12)}','${id(1)}',NULL,'sem@example.test'),('${id(13)}','${id(2)}','${id(2)}','outra@example.test');
 ALTER TABLE sdr_leads ENABLE ROW LEVEL SECURITY;CREATE POLICY empresa ON sdr_leads USING(app_is_master() OR empresa_id=app_usuario_empresa_id());`);const sql=readFileSync('supabase/sql/conectcon-sdr-email-autorizacao.sql','utf8');await db.exec(sql);await db.exec(sql);},30000);
 afterAll(()=>db.close());
 it('colaborador envia só seu lead',async()=>{expect((await user(1)).email).toBe('proprio@example.test');expect(await user(1,1,11)).toBeNull();});
 it('sem responsável fica só para gestão',async()=>{expect(await user(1,1,12)).toBeNull();expect((await user(3,1,12)).email).toBe('sem@example.test');});
 it('gestor alcança equipe, não outra empresa',async()=>{expect((await user(3,1,11)).email).toBe('colega@example.test');await expect(user(3,2,13)).rejects.toThrow('Empresa não autorizada');});
 it('master pode consultar outra empresa autorizada explicitamente',async()=>{expect((await user(4,2,13)).email).toBe('outra@example.test');});
 it('empresa falsa do lead não devolve dados',async()=>{expect(await user(1,1,13)).toBeNull();});
 it('sem sessão e anon não enviam',async()=>{await db.exec(`SELECT set_config('test.uid','',false);SET ROLE authenticated;`);try{await expect(db.query(`SELECT sdr_email_contexto('${id(10)}','${id(1)}')`)).rejects.toThrow('Sessão');}finally{await db.exec('RESET ROLE');}await db.exec('SET ROLE anon');try{await expect(db.query(`SELECT sdr_email_contexto('${id(10)}','${id(1)}')`)).rejects.toThrow(/permission denied/);}finally{await db.exec('RESET ROLE');}});
});
