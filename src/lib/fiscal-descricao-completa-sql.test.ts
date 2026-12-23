import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
const sql = readFileSync(new URL('../../supabase/sql/conectcon-fiscal-descricao-completa.sql', import.meta.url), 'utf8');
const codigoSql = readFileSync(new URL('../../supabase/sql/conectcon-fiscal-codigo-item.sql', import.meta.url), 'utf8');
const base = readFileSync(new URL('../../supabase/sql/conectcon-notas-recebiveis.sql', import.meta.url), 'utf8');
const contexto = base.slice(base.indexOf('CREATE OR REPLACE FUNCTION public.fn_fiscal_contexto('), base.indexOf('CREATE OR REPLACE FUNCTION public.fn_fiscal_rascunhos('));
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
async function setup() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon;
    CREATE FUNCTION fiscal_autorizar(p uuid,a text) RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN
      IF p::text <> current_setting('test.empresa') THEN RAISE EXCEPTION 'Sem acesso'; END IF; RETURN p;
    END $$;
    CREATE TABLE financeiro_titulos(id uuid,empresa_id uuid,tipo text,status text,parceiro_id uuid,valor numeric,descricao text,data_competencia date,vencimento date,origem_id uuid,origem_tipo text);
    CREATE TABLE financeiro_titulos_itens(item_id uuid,descricao text,quantidade numeric,valor numeric,origem_tipo text,origem_id uuid,titulo_id uuid,empresa_id uuid);
    CREATE TABLE orcamentos(id uuid,empresa_id uuid,parceiro_id uuid,numero text);
    CREATE TABLE orcamento_itens(id uuid,orcamento_id uuid,item_id uuid,detalhe text,quantidade numeric,valor_unitario numeric,natureza text,faturar_para_id uuid);
    CREATE TABLE itens(id uuid,descricao text,modelo text,itens_marcas_id uuid);
    CREATE TABLE itens_marcas(id uuid,descricao text);
    CREATE TABLE cobranca_regua(empresa_id uuid,fiscal_config jsonb);
    SET test.empresa = '${id(10)}';
    INSERT INTO orcamentos VALUES ('${id(1)}','${id(10)}','${id(20)}','#2026-0007');
    INSERT INTO itens_marcas VALUES ('${id(30)}','Alianza');
    INSERT INTO itens VALUES ('${id(2)}','Catraca','Mini Torniquete PT ALZ','${id(30)}'),('${id(3)}','Serviço',NULL,NULL);
    INSERT INTO orcamento_itens VALUES ('${id(4)}','${id(1)}','${id(2)}','Portaria',2,18700.82,'produto',NULL),('${id(5)}','${id(1)}','${id(3)}','Instalação',1,100,'servico',NULL);
    INSERT INTO financeiro_titulos VALUES ('${id(6)}','${id(10)}','receber','aberto','${id(20)}',100,'Parcela',NULL,NULL,'${id(1)}','oferta');
    INSERT INTO financeiro_titulos_itens VALUES ('${id(2)}','Catraca',2,100,'oferta_item','${id(4)}','${id(6)}','${id(10)}');
  `);
  await db.exec(contexto);
  await db.exec(`ALTER TABLE financeiro_titulos ADD COLUMN nfe_valor numeric, ADD COLUMN nota_ref text, ADD COLUMN nfe_numero text, ADD COLUMN nfse_numero text, ADD COLUMN nao_emitir_nf boolean;
    ALTER TABLE financeiro_titulos_itens ADD COLUMN id uuid DEFAULT gen_random_uuid();
    CREATE TABLE notas_fiscais(id uuid DEFAULT gen_random_uuid(),empresa_id uuid,tipo text,status text,numero text,valor numeric,titulo_id uuid,orcamento_id uuid,parceiro_id uuid,competencia date,chave_origem text,itens jsonb,discriminacao text,created_at timestamptz DEFAULT now());
    CREATE FUNCTION fiscal_nota_do_titulo(uuid,uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;`);
  const canceladas = readFileSync(new URL('../../supabase/sql/conectcon-notas-canceladas-parcelas.sql', import.meta.url), 'utf8');
  await db.exec(canceladas.slice(canceladas.indexOf('CREATE OR REPLACE FUNCTION public.fiscal_motor_automatico('), canceladas.indexOf('REVOKE ALL ON FUNCTION public.fiscal_motor_automatico')));
  await db.exec('REVOKE ALL ON FUNCTION fn_fiscal_contexto(uuid,text,uuid) FROM PUBLIC; GRANT EXECUTE ON FUNCTION fn_fiscal_contexto(uuid,text,uuid) TO authenticated;');
  return db;
}
describe('consulta fiscal com descrição completa', () => {
  it('acrescenta o código nas duas origens, reaplicável e sem mudar grants ou notas', async () => {
    const db = await setup();
    try {
      await db.exec(`ALTER TABLE itens ADD COLUMN codigo text; UPDATE itens SET codigo='P00057' WHERE id='${id(2)}';`);
      await db.exec(sql); await db.exec(codigoSql); await db.exec(codigoSql);
      for (const [origem, origemId] of [['oferta', id(1)], ['titulo', id(6)]]) {
        const r = await db.query<{ctx: {catalogo: Record<string,unknown>[]}}>('SELECT fn_fiscal_contexto($1,$2,$3) AS ctx', [id(10), origem, origemId]);
        expect(r.rows[0]?.ctx.catalogo.find(i=>i['id']===id(2))).toMatchObject({codigo:'P00057',descricao:'Catraca',marca:'Alianza',modelo:'Mini Torniquete PT ALZ'});
      }
      expect((await db.query('SELECT count(*)::int AS n FROM notas_fiscais')).rows).toEqual([{n:0}]);
      expect((await db.query("SELECT has_function_privilege('anon','fn_fiscal_contexto(uuid,text,uuid)','EXECUTE') AS anon, has_function_privilege('authenticated','fn_fiscal_contexto(uuid,text,uuid)','EXECUTE') AS auth")).rows).toEqual([{anon:false,auth:true}]);
      await expect(db.query('SELECT fn_fiscal_contexto($1,$2,$3)', [id(11),'oferta',id(1)])).rejects.toThrow('Sem acesso');
    } finally { await db.close(); }
  }, 20000);
  it('recusa projeção incompatível de código sem sobrescrever a função', async () => {
    const db = new PGlite();
    try {
      await db.exec(`CREATE FUNCTION fn_fiscal_contexto(uuid,text,uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;`);
      await expect(db.exec(codigoSql)).rejects.toThrow('incompatível');
      await db.exec('ROLLBACK');
      expect((await db.query('SELECT fn_fiscal_contexto(NULL,NULL,NULL) AS ctx')).rows).toEqual([{ctx:{}}]);
    } finally { await db.close(); }
  }, 20000);
  it('acrescenta marca/modelo nas duas origens, preserva valores, detalhes, autorização e grants e permite reaplicar', async () => {
    const db = await setup();
    try {
      await db.exec(sql); await db.exec(sql);
      for (const [origem, origemId] of [['oferta', id(1)], ['titulo', id(6)]]) {
        const r = await db.query<{ctx: {catalogo: Record<string,unknown>[]; linhas: Record<string,unknown>[]}}>('SELECT fn_fiscal_contexto($1,$2,$3) AS ctx', [id(10), origem, origemId]);
        expect(r.rows[0]?.ctx.catalogo.find(i=>i['id']===id(2))).toMatchObject({descricao:'Catraca',marca:'Alianza',modelo:'Mini Torniquete PT ALZ'});
        if (origem === 'oferta') {
          expect(r.rows[0]?.ctx.linhas[0]).toMatchObject({detalhe:'Portaria',valor_unitario:18700.82});
          expect(r.rows[0]?.ctx.catalogo.find(i=>i['id']===id(3))).toMatchObject({marca:null,modelo:null});
        }
      }
      expect((await db.query("SELECT has_function_privilege('anon','fn_fiscal_contexto(uuid,text,uuid)','EXECUTE') AS anon, has_function_privilege('authenticated','fn_fiscal_contexto(uuid,text,uuid)','EXECUTE') AS auth")).rows).toEqual([{anon:false,auth:true}]);
      const n = await db.query<{n:string}>('SELECT fiscal_motor_automatico($1) AS n',[id(6)]);
      expect((await db.query('SELECT discriminacao,itens,valor::text FROM notas_fiscais WHERE id=$1',[n.rows[0]?.n])).rows).toEqual([{discriminacao:'Catraca Alianza Mini Torniquete PT ALZ',itens:[{item_id:null,descricao:'Catraca Alianza Mini Torniquete PT ALZ',quantidade:1,valor_unitario:100,total:100}],valor:'100'}]);
      await expect(db.query('SELECT fn_fiscal_contexto($1,$2,$3)', [id(11),'oferta',id(1)])).rejects.toThrow('Sem acesso');
    } finally { await db.close(); }
  }, 20000);
  it('recusa função incompatível sem sobrescrevê-la', async () => {
    const db = new PGlite();
    try {
      await db.exec(`CREATE FUNCTION fn_fiscal_contexto(uuid,text,uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;`);
      await expect(db.exec(sql)).rejects.toThrow('definição diferente');
      await db.exec('ROLLBACK');
      expect((await db.query('SELECT fn_fiscal_contexto(NULL,NULL,NULL) AS ctx')).rows).toEqual([{ctx:{}}]);
    } finally { await db.close(); }
  }, 20000);
});
