import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
const sql = readFileSync(new URL('../../supabase/sql/conectcon-notas-canceladas-parcelas.sql', import.meta.url), 'utf8');
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
async function setup() {
 const db = new PGlite();
 await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE FUNCTION fiscal_autorizar(p uuid,a text) RETURNS uuid LANGUAGE sql AS $$ SELECT p $$;
 CREATE TABLE parceiros(id uuid,razao_social text,nome_fantasia text,documento text);
 CREATE TABLE orcamentos(id uuid,numero text);
 CREATE TABLE financeiro_titulos(id uuid PRIMARY KEY,empresa_id uuid,tipo text,status text,categoria text,parceiro_id uuid,
 valor numeric,valor_pago numeric,vencimento date,descricao text,origem_tipo text,origem_id uuid,nfe_numero text,nfe_serie text,nfe_valor numeric,
 nfse_numero text,nfse_valor numeric,nfse_rps text,nota_ref text,nota_status text,nao_emitir_nf boolean,data_competencia date);
 CREATE TABLE notas_fiscais(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),empresa_id uuid,tipo text,status text,numero text,ref text,serie text,valor numeric,
 titulo_id uuid,orcamento_id uuid,parceiro_id uuid,competencia date,chave_origem text,itens jsonb,discriminacao text,erro text,pdf_url text,xml_url text,created_at timestamptz DEFAULT now());
 INSERT INTO financeiro_titulos(id,empresa_id,tipo,status,categoria,parceiro_id,valor,valor_pago,origem_tipo,origem_id,nfse_numero,nfse_valor,nfe_numero,nfe_valor,nao_emitir_nf)
 VALUES ('${id(1)}','${id(10)}','receber','pago','Implantação / Venda','${id(30)}',12225.72,12225.72,'oferta','${id(20)}','596',8000,'55',20000,false),
 ('${id(2)}','${id(10)}','receber','aberto','Implantação / Venda','${id(30)}',12225.72,0,'oferta','${id(20)}','596',8000,'55',20000,true),
 ('${id(3)}','${id(11)}','receber','aberto','Implantação / Venda','${id(30)}',100,0,'oferta','${id(20)}','596',8000,NULL,NULL,true),
 ('${id(4)}','${id(10)}','receber','aberto','Mensalidade de contrato','${id(30)}',100,0,'oferta','${id(20)}','596',100,NULL,NULL,false);
 INSERT INTO notas_fiscais(id,empresa_id,tipo,status,numero,valor,orcamento_id,parceiro_id)
 VALUES ('${id(100)}','${id(10)}','nfse','cancelada','596',8000,'${id(20)}','${id(31)}');`);
 await db.exec(sql);
 return db;
}
describe('cancelamento fiscal nas parcelas', () => {
 it('corrige cancelamentos antigos sem alterar baixa, NF-e, mensalidade ou outra empresa; reaplicável', async () => {
  const db = await setup();
  await db.exec(sql);
  const r = await db.query('SELECT id,nfse_numero,nfse_valor::text,nfe_numero,valor::text,valor_pago::text,nao_emitir_nf FROM financeiro_titulos ORDER BY id');
  expect(r.rows[0]).toMatchObject({nfse_numero:null,nfse_valor:null,nfe_numero:'55',valor:'12225.72',valor_pago:'12225.72',nao_emitir_nf:false});
  expect(r.rows[1]).toMatchObject({nfse_numero:null,nao_emitir_nf:true});
  expect(r.rows[2]).toMatchObject({nfse_numero:'596'});
  expect(r.rows[3]).toMatchObject({nfse_numero:'596'});
  const n = await db.query('SELECT numero,status FROM notas_fiscais');
  expect(n.rows).toEqual([{numero:'596',status:'cancelada'}]);
  await db.close();
 });
 it('consulta por parcela inclui o histórico da Oferta e mantém o escopo da empresa', async () => {
  const db = await setup();
  const r = await db.query<{n: Record<string,unknown>}>('SELECT fn_fiscal_notas($1,ARRAY[$2::uuid]) AS n',[id(10),id(2)]);
  expect(r.rows[0]?.n).toMatchObject({status:'cancelada',numero:'596',titulo_ids:[id(2)]});
  expect((await db.query('SELECT fn_fiscal_notas($1,ARRAY[$2::uuid])',[id(11),id(3)])).rows).toEqual([]);
  await db.close();
 });
 it('cancelar uma entre várias notas mantém as autorizadas e não apaga uma substituta', async () => {
  const db = await setup();
  await db.exec(`UPDATE notas_fiscais SET status='autorizada' WHERE id='${id(100)}';
   INSERT INTO notas_fiscais(id,empresa_id,tipo,status,numero,valor,orcamento_id,parceiro_id) VALUES
   ('${id(101)}','${id(10)}','nfse','autorizada','600',9000,'${id(20)}','${id(31)}');
   UPDATE financeiro_titulos SET nfse_numero='596, 600',nfse_valor=17000 WHERE id='${id(2)}';
   UPDATE notas_fiscais SET status='cancelada' WHERE id='${id(100)}';`);
  expect((await db.query('SELECT nfse_numero,nfse_valor::text FROM financeiro_titulos WHERE id=$1',[id(2)])).rows).toEqual([{nfse_numero:'600',nfse_valor:'9000'}]);
  await db.exec(sql);
  expect((await db.query('SELECT nfse_numero FROM financeiro_titulos WHERE id=$1',[id(2)])).rows).toEqual([{nfse_numero:'600'}]);
  await db.close();
 });
 it('cancelamento ligado diretamente ao título limpa só seu canal e mantém histórico com estado correto', async () => {
  const db = await setup();
  await db.exec(`UPDATE financeiro_titulos SET nfse_numero='700',nota_ref='direta',nota_status='autorizada' WHERE id='${id(4)}';
  INSERT INTO notas_fiscais(id,empresa_id,tipo,status,numero,ref,valor,titulo_id) VALUES
  ('${id(102)}','${id(10)}','nfse','autorizada','700','direta',100,'${id(4)}');
  UPDATE notas_fiscais SET status='cancelada' WHERE id='${id(102)}';`);
  expect((await db.query('SELECT nfse_numero,nota_status,nota_ref,valor::text FROM financeiro_titulos WHERE id=$1',[id(4)])).rows).toEqual([{nfse_numero:null,nota_status:'cancelada',nota_ref:'direta',valor:'100'}]);
  await db.close();
 });
 it('régua não reemite canceladas por Oferta nem diretas, mas emite títulos inéditos', async () => {
  const db = await setup();
  expect((await db.query('SELECT fiscal_motor_automatico($1) AS n',[id(1)])).rows).toEqual([{n:null}]);
  await db.exec(`INSERT INTO financeiro_titulos(id,empresa_id,tipo,status,categoria,descricao,valor) VALUES
   ('${id(5)}','${id(10)}','receber','aberto','Serviço','Serviço inédito',100);
   INSERT INTO notas_fiscais(id,empresa_id,tipo,status,numero,valor,titulo_id) VALUES
   ('${id(104)}','${id(10)}','nfse','cancelada','700',100,'${id(4)}');
   UPDATE financeiro_titulos SET nfse_numero=NULL,nota_ref=NULL WHERE id='${id(4)}';`);
  expect((await db.query('SELECT fiscal_motor_automatico($1) AS n',[id(4)])).rows).toEqual([{n:null}]);
  const nova=await db.query<{n:string|null}>('SELECT fiscal_motor_automatico($1) AS n',[id(5)]);
  expect(nova.rows[0]?.n).toBeTruthy();
  expect((await db.query('SELECT titulo_id,valor::text FROM notas_fiscais WHERE id=$1',[nova.rows[0]?.n])).rows)
   .toEqual([{titulo_id:id(5),valor:'100'}]);
  await db.close();
 });
 it('cancelar NF-e limpa produtos e preserva a NFS-e autorizada', async () => {
  const db = await setup();
  await db.exec(`INSERT INTO notas_fiscais(id,empresa_id,tipo,status,numero,valor,orcamento_id,parceiro_id) VALUES
   ('${id(103)}','${id(10)}','nfe','autorizada','55',20000,'${id(20)}','${id(31)}');
   UPDATE financeiro_titulos SET nfse_numero='800',nfse_valor=500 WHERE id='${id(2)}';
   UPDATE notas_fiscais SET status='cancelada' WHERE id='${id(103)}';`);
  expect((await db.query('SELECT nfe_numero,nfe_valor,nfse_numero,nfse_valor::text FROM financeiro_titulos WHERE id=$1',[id(2)])).rows)
   .toEqual([{nfe_numero:null,nfe_valor:null,nfse_numero:'800',nfse_valor:'500'}]);
  await db.close();
 });
 it('venda com vários pagadores não associa a nota de outro pagador', async () => {
  const db = await setup();
  await db.exec(`UPDATE financeiro_titulos SET parceiro_id='${id(32)}' WHERE id='${id(2)}'`);
  expect((await db.query('SELECT fn_fiscal_notas($1,ARRAY[$2::uuid])',[id(10),id(2)])).rows).toEqual([]);
  await db.close();
 });
});
