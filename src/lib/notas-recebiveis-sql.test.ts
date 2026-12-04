import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
const db=new PGlite();
const empresa='00000000-0000-0000-0000-000000000001';
const cliente='00000000-0000-0000-0000-000000000002';
const titulo='00000000-0000-0000-0000-000000000003';
const outra='00000000-0000-0000-0000-000000000004';
const nota={titulo_id:titulo,parceiro_id:cliente,tipo:'nfse',valor:599,itens:[{descricao:'Mensalidade',quantidade:1,valor_unitario:599,total:599}],competencia:'2026-11-01'};
async function criar(n:unknown=nota,emp=empresa){return db.query<{n:{id:string;existente:boolean}}>('SELECT fn_fiscal_rascunhos($1,$2) AS n',[emp,JSON.stringify([n])]);}
describe('Procedures fiscais do recebível',()=>{
 beforeAll(async()=>{
 await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
 CREATE TABLE empresas(id uuid PRIMARY KEY); CREATE TABLE parceiros(id uuid PRIMARY KEY,empresa_id uuid,razao_social text,nome_fantasia text,documento text);
 CREATE TABLE orcamentos(id uuid PRIMARY KEY,empresa_id uuid,parceiro_id uuid,numero text);
 CREATE TABLE orcamento_itens(id uuid,orcamento_id uuid,item_id uuid,detalhe text,quantidade numeric,valor_unitario numeric,natureza text,faturar_para_id uuid);
 CREATE TABLE itens(id uuid,descricao text);
 CREATE TABLE financeiro_titulos(id uuid PRIMARY KEY,empresa_id uuid,tipo text,status text,categoria text,parceiro_id uuid,valor numeric,descricao text,data_competencia date,vencimento date,origem_tipo text,origem_id uuid,nota_ref text,nota_status text,nota_numero text,nota_pdf_url text,nota_xml_url text,nota_erro text,nfe_valor numeric,nfse_valor numeric,nfe_numero text,nfe_serie text,nfse_numero text);
 CREATE TABLE financeiro_titulos_itens(titulo_id uuid,empresa_id uuid,item_id uuid,descricao text,quantidade numeric,valor numeric,origem_tipo text,origem_id uuid);
 CREATE TABLE cobranca_regua(empresa_id uuid,fiscal_config jsonb,nfe_config jsonb,fiscal_ambiente text);CREATE TABLE cobranca_segredos(empresa_id uuid,fiscal_token text);
 CREATE TABLE notas_fiscais(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),empresa_id uuid,tipo text,status text DEFAULT 'rascunho',parceiro_id uuid,orcamento_id uuid,titulo_id uuid,valor numeric,itens jsonb,discriminacao text,ref text UNIQUE,numero text,serie text,erro text,pdf_url text,xml_url text,created_at timestamptz DEFAULT now());
 CREATE FUNCTION fin_rpc_empresa(e uuid) RETURNS uuid LANGUAGE sql AS $$ SELECT CASE WHEN e='${empresa}'::uuid THEN e ELSE NULL END $$;
 CREATE FUNCTION cond_financeiro_permissao(a text,p text) RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('test.perm',true),'true')='true' $$;
 INSERT INTO empresas VALUES('${empresa}');INSERT INTO parceiros VALUES('${cliente}','${empresa}','Cliente',NULL,'12345678000190');
 INSERT INTO financeiro_titulos(id,empresa_id,tipo,status,parceiro_id,valor,descricao,vencimento) VALUES('${titulo}','${empresa}','receber','aberto','${cliente}',599,'Mensalidade','2026-11-25');`);
 const sql=await readFile(new URL('../../supabase/sql/conectcon-notas-recebiveis.sql',import.meta.url),'utf8');await db.exec(sql);await db.exec(sql);
 });
 afterAll(async()=>{await db.close();});
 it('reexecução do SQL e duas criações mantêm um só rascunho',async()=>{const a=await criar();const b=await criar();expect(a.rows[0]?.n.id).toBe(b.rows[0]?.n.id);expect(b.rows[0]?.n.existente).toBe(true);});
 it('lê a nota por empresa sem alterar o título/valor',async()=>{const r=await db.query<{n:{titulo_id:string;valor:number}}>('SELECT fn_fiscal_notas($1) AS n',[empresa]);expect(r.rows[0]?.n.titulo_id).toBe(titulo);expect(r.rows[0]?.n.valor).toBe(599);const t=await db.query<{valor:string;status:string}>('SELECT valor,status FROM financeiro_titulos WHERE id=$1',[titulo]);expect(Number(t.rows[0]?.valor)).toBe(599);expect(t.rows[0]?.status).toBe('aberto');});
 it('bloqueia empresa não autorizada',async()=>{await expect(criar(nota,outra)).rejects.toThrow('Sem permissão');});
 it('bloqueia perfil sem permissão',async()=>{await db.exec("SELECT set_config('test.perm','false',false)");await expect(criar()).rejects.toThrow('Sem permissão');await db.exec("SELECT set_config('test.perm','true',false)");});
 it('impede total fiscal diferente do recebível',async()=>{await expect(criar({...nota,valor:600,itens:[{total:600}]})).rejects.toThrow('Total fiscal diferente');});
 it('manual e automático reaproveitam a mesma nota',async()=>{const a=await criar();const b=await db.query<{id:string}>('SELECT fiscal_motor_automatico($1) AS id',[titulo]);expect(b.rows[0]?.id).toBe(a.rows[0]?.n.id);});
 it('reserva antes do envio e impede segunda tentativa em processamento',async()=>{const a=await criar();const id=a.rows[0]?.n.id;if(!id)throw new Error('nota ausente');const r=await db.query<{ref:string}>('SELECT fiscal_motor_reservar($1,$2) AS ref',[id,'producao']);expect(r.rows[0]?.ref).toBe('t00000000000000000000');await expect(db.query('SELECT fiscal_motor_reservar($1,$2)',[id,'producao'])).rejects.toThrow('já enviada');const t=await db.query<{status:string}>('SELECT nota_status AS status FROM financeiro_titulos WHERE id=$1',[titulo]);expect(t.rows[0]?.status).toBe('processando');});
 it('autorização sincroniza número e PDF nas duas telas sem alterar recebimento',async()=>{await db.exec(`UPDATE financeiro_titulos SET nota_status='autorizada',nota_numero='123',nota_pdf_url='https://example.com/nf.pdf' WHERE id='${titulo}'`);const r=await db.query<{status:string;numero:string}>('SELECT status,numero FROM notas_fiscais WHERE titulo_id=$1',[titulo]);expect(r.rows[0]).toEqual({status:'autorizada',numero:'123'});});
 it('mensalidades de novembro e dezembro não colidem com implantação da Oferta',async()=>{
 const oferta='00000000-0000-0000-0000-000000000005';
 await db.exec(`INSERT INTO orcamentos VALUES('${oferta}','${empresa}','${cliente}','2026-1')`);
 const base={orcamento_id:oferta,parceiro_id:cliente,tipo:'nfse',valor:599,itens:nota.itens};
 const inicial=await criar({...base,recorrente:false});
 const nov=await criar({...base,recorrente:true,competencia:'2026-11-01'});
 const dez=await criar({...base,recorrente:true,competencia:'2026-12-01'});
 const repetida=await criar({...base,recorrente:true,competencia:'2026-11-01'});
 expect(nov.rows[0]?.n.id).not.toBe(inicial.rows[0]?.n.id);
 expect(dez.rows[0]?.n.id).not.toBe(nov.rows[0]?.n.id);
 expect(repetida.rows[0]?.n.id).toBe(nov.rows[0]?.n.id);
 });
 it('procedures do motor não são executáveis por usuários comuns',async()=>{
 const r=await db.query<{ok:boolean}>("SELECT has_function_privilege('authenticated','fiscal_motor_contexto(uuid)','EXECUTE') AS ok");expect(r.rows[0]?.ok).toBe(false);
 const motor=await db.query<{ok:boolean}>("SELECT has_function_privilege('authenticated','fn_motor_cobranca_segredos()','EXECUTE') AS ok");expect(motor.rows[0]?.ok).toBe(false);
 });

});
