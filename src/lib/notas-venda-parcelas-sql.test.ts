import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { it, expect } from "vitest";
it("corrige as parcelas da Oferta", async () => {
  const db = new PGlite();
  await db.exec(`CREATE TABLE parceiros(id uuid,razao_social text,nome_fantasia text,documento text);
  CREATE TABLE orcamentos(id uuid PRIMARY KEY,numero text);
  CREATE TABLE financeiro_titulos(id uuid PRIMARY KEY,empresa_id uuid,tipo text,status text,categoria text,parceiro_id uuid,valor numeric,descricao text,vencimento date,origem_tipo text,origem_id uuid,nfe_numero text,nfe_serie text,nfe_valor numeric,nfse_numero text,nfse_valor numeric,nao_emitir_nf boolean,nota_ref text,data_competencia date);
  CREATE TABLE notas_fiscais(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),empresa_id uuid,tipo text,status text,parceiro_id uuid,orcamento_id uuid,titulo_id uuid,valor numeric,itens jsonb,numero text,serie text,erro text,pdf_url text,xml_url text,competencia date,chave_origem text,created_at timestamptz DEFAULT now());
  DO $$ BEGIN CREATE ROLE service_role; CREATE ROLE anon; CREATE ROLE authenticated; EXCEPTION WHEN others THEN NULL; END $$; CREATE FUNCTION fiscal_autorizar(p uuid,a text) RETURNS uuid LANGUAGE sql AS $$ SELECT p $$;
  INSERT INTO orcamentos VALUES('00000000-0000-0000-0000-0000000000a1','2026-0036');
  INSERT INTO financeiro_titulos VALUES
   ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000e1','receber','aberto','Implantação / Venda','00000000-0000-0000-0000-0000000000c2',876.88,'Impl 1/2','2026-12-21','oferta','00000000-0000-0000-0000-0000000000a1',NULL,NULL,231.72,NULL,645.16,true),
   ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-0000000000e1','receber','aberto','Implantação / Venda','00000000-0000-0000-0000-0000000000c2',876.88,'Impl 2/2','2027-01-21','oferta','00000000-0000-0000-0000-0000000000a1',NULL,NULL,231.72,NULL,645.16,false);
  INSERT INTO notas_fiscais(empresa_id,tipo,status,parceiro_id,orcamento_id,valor,numero,serie,chave_origem) VALUES
   ('00000000-0000-0000-0000-0000000000e1','nfe','autorizada','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000a1',463.44,'5','1','oferta:x:y:nfe:implantacao'),
   ('00000000-0000-0000-0000-0000000000e1','nfse','autorizada','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000a1',1290.32,'595',NULL,'oferta:x:y:nfse:implantacao');`);
  await db.exec(readFileSync(new URL("../../supabase/sql/conectcon-notas-venda-parcelas-corrigir.sql", import.meta.url),"utf8").replace(/NOTIFY[^;]*;/,""));
  const r = await db.query("SELECT descricao,nfe_numero,nfe_serie,nfe_valor::text,nfse_numero,nfse_valor::text,nao_emitir_nf FROM financeiro_titulos ORDER BY vencimento");
  expect(r.rows).toEqual([
    { descricao:"Impl 1/2", nfe_numero:"5", nfe_serie:"1", nfe_valor:"463.44", nfse_numero:"595", nfse_valor:"1290.32", nao_emitir_nf:false },
    { descricao:"Impl 2/2", nfe_numero:"5", nfe_serie:"1", nfe_valor:"463.44", nfse_numero:"595", nfse_valor:"1290.32", nao_emitir_nf:true }]);
  // A régua não gera nota nova para parcelas que já têm a nota integral.
  for (const id of ["00000000-0000-0000-0000-000000000001","00000000-0000-0000-0000-000000000002"]) {
    const a = await db.query<{ n: string | null }>("SELECT fiscal_motor_automatico($1) AS n", [id]);
    expect(a.rows[0]?.n).toBeNull();
  }
});
