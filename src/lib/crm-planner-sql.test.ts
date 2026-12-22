import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
const db=new PGlite();
const id=(n:number)=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const sql=readFileSync(new URL('../../supabase/sql/conectcon-crm-planner.sql',import.meta.url),'utf8');
const rows=async(q:string)=> (await db.query<Record<string,unknown>>(q)).rows;
const rpc=async(fn:string)=>(await rows(`select ${fn} r`))[0]?.['r'];
describe('CRM Planner no banco',()=>{
 beforeAll(async()=>{
  await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('teste.auth',true),'')::uuid$$;
  CREATE FUNCTION app_meu_usuario_id() RETURNS uuid LANGUAGE sql AS $$SELECT '${id(10)}'::uuid$$;
  CREATE FUNCTION app_ve_tudo() RETURNS boolean LANGUAGE sql AS $$SELECT coalesce(current_setting('teste.gestor',true),'true')='true'$$;
  CREATE FUNCTION fin_rpc_empresa(uuid) RETURNS uuid LANGUAGE sql AS $$SELECT CASE WHEN $1='${id(1)}'::uuid THEN $1 END$$;
  CREATE FUNCTION planner_empresa(uuid) RETURNS uuid LANGUAGE plpgsql AS $$BEGIN IF auth.uid() IS NULL OR $1<>'${id(1)}'::uuid THEN RAISE EXCEPTION 'Empresa não autorizada';END IF;RETURN $1;END$$;
  CREATE TABLE empresas(id uuid PRIMARY KEY,empresa_pai_id uuid,titulo text,nome text,is_lead boolean);
  CREATE TABLE usuarios(id uuid PRIMARY KEY,empresa_id uuid);
  CREATE TABLE crm_interacoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),empresa_id uuid,cliente_id uuid,usuario_id uuid,texto text,tipo text,proxima_acao_em timestamptz,proxima_acao_tipo text,ocorrido_em timestamptz DEFAULT now());
  CREATE TABLE tarefas_usuarios(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),empresa_id uuid,criado_por uuid,responsavel_id uuid,titulo text,descricao text,data_entrega date,data_planejada date,status text);
  CREATE TABLE crm_contatos(id uuid PRIMARY KEY,cliente_id uuid,empresa_id uuid,nome text,cargo text,telefone text,email text,ativo boolean,data_nascimento date,criado_por uuid);

  INSERT INTO empresas VALUES('${id(1)}',null,'ConectCon','ConectCon',false),('${id(2)}','${id(1)}','Cliente','Cliente',true),('${id(3)}','${id(1)}','Nunca','Nunca',true),('${id(4)}','${id(9)}','Oculto','Oculto',true);
  INSERT INTO usuarios VALUES('${id(10)}','${id(1)}'),('${id(11)}','${id(1)}');
  INSERT INTO crm_contatos VALUES('${id(20)}','${id(2)}','${id(1)}','Ana','Síndica',null,null,true,'1980-02-29','${id(10)}'),('${id(21)}','${id(2)}','${id(1)}','Bia','Gerente',null,null,true,'1980-02-28','${id(11)}'),('${id(22)}','${id(4)}','${id(9)}','Oculta','Gerente',null,null,true,'1980-02-28','${id(10)}');
  INSERT INTO crm_interacoes(id,empresa_id,cliente_id,usuario_id,texto,tipo,proxima_acao_tipo,proxima_acao_em) VALUES('${id(29)}','${id(1)}','${id(2)}','${id(10)}','Ação anterior à instalação','nota','visita','2026-12-23T12:00Z');
  SET teste.auth='${id(10)}';`);
  await db.exec(sql); await db.exec(sql);
 });
 afterAll(async()=>{await db.close()});
 it('instala e reaplica com titulo/nome sem aliases legados, materializando a ação existente uma única vez',async()=>{
  expect(await rows(`select titulo,descricao from tarefas_usuarios where crm_interacao_id='${id(29)}'`)).toEqual([{titulo:'[CRM] visita — Cliente',descricao:'Ação anterior à instalação'}]);
  await db.exec(`delete from crm_interacoes where id='${id(29)}'`);
 });
 it('ação cria uma tarefa, edição não duplica e usa data de São Paulo',async()=>{
  await db.exec(`insert into crm_interacoes(id,empresa_id,cliente_id,usuario_id,texto,tipo,proxima_acao_tipo,proxima_acao_em) values('${id(30)}','${id(1)}','${id(2)}','${id(10)}','Ligar sobre contrato','nota','ligacao','2026-12-23T01:00:00Z');`);
  expect((await rows('select data_entrega::text, titulo from tarefas_usuarios'))[0]).toMatchObject({data_entrega:'2026-12-22',titulo:'[CRM] ligacao — Cliente'});
  await db.exec(`update crm_interacoes set texto='Novo resumo',proxima_acao_em='2026-12-24T12:00Z' where id='${id(30)}'`);
  expect(await rows('select descricao,data_entrega::text from tarefas_usuarios')).toEqual([{descricao:'Novo resumo',data_entrega:'2026-12-24'}]);
 });
 it('conclusão não reabre ao editar ou reaplicar o script',async()=>{
  await db.exec(`update tarefas_usuarios set status='concluida';update crm_interacoes set texto='Mais um resumo' where id='${id(30)}'`);await db.exec(sql);
  expect(await rows('select status from tarefas_usuarios')).toEqual([{status:'concluida'}]);
 });
 it('remover ação exclui só tarefa aberta, excluir interação preserva concluída',async()=>{
  await db.exec(`insert into crm_interacoes(id,empresa_id,cliente_id,usuario_id,tipo,texto,proxima_acao_tipo,proxima_acao_em) values('${id(31)}','${id(1)}','${id(2)}','${id(10)}','nota','Teste','visita','2026-12-23T12:00Z');update crm_interacoes set proxima_acao_em=null where id='${id(31)}';delete from crm_interacoes where id='${id(30)}'`);
  expect(await rows('select status,crm_interacao_id from tarefas_usuarios')).toEqual([{status:'concluida',crm_interacao_id:null}]);
 });
 it('não pode atribuir ação a colega ou outra empresa nem trocar identidade vinculada',async()=>{
  await expect(db.exec(`insert into crm_interacoes(empresa_id,cliente_id,usuario_id,texto,proxima_acao_tipo,proxima_acao_em) values('${id(1)}','${id(2)}','${id(11)}','x','ligacao',now())`)).rejects.toThrow('própria agenda');
  await expect(db.exec(`insert into crm_interacoes(empresa_id,cliente_id,usuario_id,texto,proxima_acao_tipo,proxima_acao_em) values('${id(9)}','${id(4)}','${id(10)}','x','ligacao',now())`)).rejects.toThrow('responsável válido');
 });
 it('aniversários anuais: gestão vê empresa, colaborador seus contatos, sem gerar tarefas',async()=>{
  const fn=`fn_crm_planner_aniversarios('${id(1)}','2027-02-28','2027-02-28')`;
  expect(await rpc(fn)).toMatchObject([{nome:'Ana',cliente:'Cliente',dia:'2027-02-28'},{nome:'Bia',cliente:'Cliente',dia:'2027-02-28'}]);
  await db.exec("SET teste.gestor='false'");expect(await rpc(fn)).toMatchObject([{nome:'Ana'}]);await db.exec("SET teste.gestor='true'");
  expect(await rows('select id from tarefas_usuarios')).toHaveLength(1);
  await expect(rpc(`fn_crm_planner_aniversarios('${id(9)}','2027-02-28','2027-02-28')`)).rejects.toThrow('Empresa não autorizada');
  await expect(rpc(`fn_crm_planner_aniversarios('${id(1)}','2027-01-01','2029-01-01')`)).rejects.toThrow('400 dias');
 });
 it('inatividade ignora notas e IA; nunca é separado de 30 e 60',async()=>{
  await db.exec(`insert into crm_interacoes(empresa_id,cliente_id,usuario_id,texto,tipo,ocorrido_em) values('${id(1)}','${id(2)}','${id(10)}','Ligação','ligacao',now()-interval '61 days'),('${id(1)}','${id(2)}','${id(10)}','Nota','nota',now()),('${id(1)}','${id(3)}','${id(10)}','Nota','analise_ia',now())`);
  expect(await rpc(`fn_crm_leads_inativos('${id(1)}',60,false)`)).toMatchObject({leads:[{id:id(2)}],limitado:false});
  expect(await rpc(`fn_crm_leads_inativos('${id(1)}',null,true)`)).toMatchObject({leads:[{id:id(3),ultimo_contato:null}]});
 });
 it('anon não consulta aniversários nem leads',async()=>{
  await db.exec('SET ROLE anon');try{await expect(rpc(`fn_crm_planner_aniversarios('${id(1)}','2027-02-28','2027-02-28')`)).rejects.toThrow('permission denied');}finally{await db.exec('RESET ROLE');}
 });
});
