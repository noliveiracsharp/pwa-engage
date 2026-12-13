import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
const script = readFileSync(new URL("../../supabase/sql/atendeai-reembolsos-consolidado.sql",import.meta.url),"utf8");
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12,"0")}`;
it("SQL reaplicável: união segura, total único, aprovação idempotente e rollback", async () => {
 const db = new PGlite();
 try {
 await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE SCHEMA auth;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${id(1)}'::uuid $$;
 CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
 CREATE FUNCTION app_is_master() RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.master',true)='true' $$;
 CREATE FUNCTION app_usuario_empresa_id() RETURNS uuid LANGUAGE sql AS $$ SELECT '${id(2)}'::uuid $$;
 CREATE TABLE usuarios(id uuid PRIMARY KEY,perfil_id uuid,nome text,email text); INSERT INTO usuarios VALUES('${id(1)}','${id(5)}','Nilton','teste');
 CREATE TABLE funcoes(id uuid PRIMARY KEY,path text,status boolean); INSERT INTO funcoes VALUES('${id(6)}','/reembolsos',true);
 CREATE TABLE menu(perfil_id uuid,funcoes_id uuid,can_read boolean,can_update boolean,can_delete boolean); INSERT INTO menu VALUES('${id(5)}','${id(6)}',true,true,true);
 CREATE TABLE empresas(id uuid PRIMARY KEY);
 CREATE TABLE despesas_lancamentos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),empresa_id uuid,usuario_id uuid,status text,modalidade text,data date,estabelecimento text,cnpj text,categoria text,valor numeric,comprovante text,observacao text,cartao_id uuid,fornecedor_id uuid,parcelas int DEFAULT 1,titulo_id uuid,motivo text,aprovado_por uuid,aprovado_em timestamptz);
 CREATE TABLE financeiro_titulos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),empresa_id uuid,tipo text,categoria text,parceiro_id uuid,descricao text,vencimento date,data_competencia date,valor numeric CHECK(valor>0),origem_tipo text,origem_id uuid,parcela_n int,comprovante text,observacao text);
 ALTER TABLE despesas_lancamentos ENABLE ROW LEVEL SECURITY; ALTER TABLE financeiro_titulos ENABLE ROW LEVEL SECURITY;
 CREATE POLICY own ON despesas_lancamentos TO authenticated USING(empresa_id=app_usuario_empresa_id()) WITH CHECK(empresa_id=app_usuario_empresa_id());
 CREATE POLICY own ON financeiro_titulos TO authenticated USING(empresa_id=app_usuario_empresa_id()) WITH CHECK(empresa_id=app_usuario_empresa_id());
 GRANT USAGE ON SCHEMA auth TO authenticated; GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;`);
 await db.exec(script); await db.exec(script);
 await db.exec(`INSERT INTO despesas_lancamentos(id,empresa_id,usuario_id,status,modalidade,data,estabelecimento,categoria,valor,comprovante,observacao) VALUES
 ('${id(10)}','${id(2)}','${id(1)}','pendente','reembolso','2026-12-10',NULL,'pedagio',46.5,'pedagio.jpg','Viagem'),
 ('${id(11)}','${id(2)}','${id(1)}','pendente','reembolso','2026-12-10','Trajeto','km',493.2,'km.jpg','411 km');
 SET ROLE authenticated;`);
 const merged = await db.query<{ id: string }>("SELECT fn_reembolso_unir($1::uuid[],'Escritório → Cliente') AS id",[[id(10),id(11)]]);
 expect(merged.rows[0]?.id).toBe(id(10));
 const row = await db.query<{ valor: string; estabelecimento: string; itens: { comprovante: string }[] }>("SELECT valor::text,estabelecimento,itens FROM despesas_lancamentos");
 expect(row.rows).toHaveLength(1); expect(row.rows[0]?.valor).toBe("539.70");
 expect(row.rows[0]?.estabelecimento).toBe("Escritório → Cliente"); expect(row.rows[0]?.itens.map((i)=>i.comprovante)).toEqual(["pedagio.jpg","km.jpg"]);
 await db.query("SELECT fn_reembolso_aprovar($1,'2027-01-15')",[id(10)]);
 await db.query("SELECT fn_reembolso_aprovar($1,'2027-01-15')",[id(10)]);
 const titles = await db.query<{ valor: string; tipo: string }>("SELECT valor::text,tipo FROM financeiro_titulos");
 expect(titles.rows.map((t) => ({ valor: Number(t.valor), tipo: t.tipo }))).toEqual([{valor:539.7,tipo:"pagar"}]);
 await expect(db.query("DELETE FROM despesas_lancamentos WHERE id=$1",[id(10)])).rejects.toThrow(/contas a pagar/);
 await expect(db.query("UPDATE despesas_lancamentos SET status='reprovado' WHERE id=$1",[id(10)])).rejects.toThrow(/contas a pagar/);
 await expect(db.query("INSERT INTO financeiro_titulos(empresa_id,origem_tipo,origem_id,parcela_n,valor) VALUES($1,'reembolso',$2,1,539.70)",[id(2),id(10)])).rejects.toThrow(/Já existe/);
 await expect(db.query("SELECT fn_reembolso_unir($1::uuid[],'Viagem')",[[id(10),id(11)]])).rejects.toThrow();
 await db.exec(`RESET ROLE; INSERT INTO despesas_lancamentos(id,empresa_id,usuario_id,status,modalidade,valor,parcelas) VALUES
 ('${id(12)}','${id(2)}','${id(1)}','pendente','reembolso',100,3),
 ('${id(13)}','${id(2)}','${id(1)}','pendente','reembolso',0.01,24),
 ('${id(14)}','${id(3)}','${id(1)}','pendente','reembolso',50,1);
 SET ROLE authenticated;`);
 await db.query("SELECT fn_reembolso_aprovar($1,'2027-01-31')",[id(12)]);
 const parc = await db.query<{ valor: string; venc: string }>("SELECT valor::text,vencimento::text AS venc FROM financeiro_titulos WHERE origem_id=$1 ORDER BY parcela_n",[id(12)]);
 expect(parc.rows.map((p)=>Number(p.valor))).toEqual([33.33,33.33,33.34]);
 expect(parc.rows.map((p)=>p.venc)).toEqual(["2027-01-31","2027-03-01","2027-03-31"]);
 await expect(db.query("SELECT fn_reembolso_aprovar($1,'2027-01-15')",[id(13)])).rejects.toThrow();
 expect((await db.query<{ status: string }>("SELECT status FROM despesas_lancamentos WHERE id=$1",[id(13)])).rows[0]?.status).toBe("pendente");
 expect((await db.query("SELECT id FROM financeiro_titulos WHERE origem_id=$1",[id(13)])).rows).toHaveLength(0);
 await expect(db.query("SELECT fn_reembolso_aprovar($1,'2027-01-15')",[id(14)])).rejects.toThrow();
 await db.exec("RESET ROLE; UPDATE menu SET can_update=false; SET ROLE authenticated;");
 await expect(db.query("SELECT fn_reembolso_aprovar($1,'2027-01-15')",[id(13)])).rejects.toThrow(/permissão/);
 } finally { await db.close(); }
},30000);
