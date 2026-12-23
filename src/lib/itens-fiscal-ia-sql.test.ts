import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
const sql = readFileSync(
  new URL("../../supabase/sql/conectcon-itens-fiscal-ia.sql", import.meta.url),
  "utf8",
);
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
async function setup() {
  const db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${id(1)}'::uuid $$;
 CREATE FUNCTION app_is_master() RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.master',true)='true' $$;
 CREATE FUNCTION app_usuario_empresa_id() RETURNS uuid LANGUAGE sql AS $$ SELECT '${id(2)}'::uuid $$;
 CREATE FUNCTION app_meu_usuario_id() RETURNS uuid LANGUAGE sql AS $$ SELECT '${id(1)}'::uuid $$;
 CREATE TABLE usuarios(id uuid,perfil_id uuid); INSERT INTO usuarios VALUES('${id(1)}','${id(3)}');
 CREATE TABLE vw_menu_usuario_perfil(perfil_id uuid,path text,can_read boolean,can_create boolean,can_update boolean);
 INSERT INTO vw_menu_usuario_perfil VALUES('${id(3)}','/itens',true,true,true);
 CREATE TABLE itens(id uuid PRIMARY KEY,empresa_id uuid,tipo text,ncm text,cest text,origem text,cfop_padrao text,csosn_cst text,lc116 text);
 INSERT INTO itens VALUES('${id(4)}','${id(2)}','Produto','12345678',NULL,'0','6102','500',NULL),('${id(5)}','${id(8)}','Produto',NULL,NULL,NULL,NULL,NULL,NULL),('${id(6)}','${id(2)}','Serviço Recorrente',NULL,NULL,NULL,NULL,NULL,NULL);
 SET test.master='false';`);
  await db.exec(sql);
  return db;
}
describe("gravação fiscal com preservação sob lock", () => {
  it("preserva preenchidos, preenche vazios e reaplica sem duplicar", async () => {
    const db = await setup();
    try {
      await db.exec(sql);
      const args = [
        id(2),
        id(4),
        JSON.stringify({
          ncm: "85176259",
          cest: "2106400",
          origem: "1",
          cfop_padrao: "5102",
          csosn_cst: "102",
        }),
      ];
      expect(
        (await db.query("SELECT fn_item_fiscal_ia_salvar($1,$2,$3) AS mud", args)).rows,
      ).toEqual([{ mud: { cest: "2106400" } }]);
      expect(
        (await db.query("SELECT fn_item_fiscal_ia_salvar($1,$2,$3) AS mud", args)).rows,
      ).toEqual([{ mud: {} }]);
      expect(
        (await db.query("SELECT ncm,origem,cfop_padrao,csosn_cst FROM itens WHERE id=$1", [id(4)]))
          .rows,
      ).toEqual([{ ncm: "12345678", origem: "0", cfop_padrao: "6102", csosn_cst: "500" }]);
      expect(
        (
          await db.query("SELECT fn_item_fiscal_ia_salvar($1,$2,$3,false) AS mud", [
            id(2),
            id(4),
            '{"ncm":"85176259"}',
          ])
        ).rows,
      ).toEqual([{ mud: { ncm: "85176259" } }]);
    } finally {
      await db.close();
    }
  }, 20000);
  it("nega outra empresa, falta de edição, códigos inválidos e campos de produto em serviço", async () => {
    const db = await setup();
    try {
      await expect(db.query("SELECT fn_item_fiscal_ia_autorizar($1)", [id(8)])).rejects.toThrow(
        "Empresa não autorizada",
      );
      await expect(
        db.query("SELECT fn_item_fiscal_ia_salvar($1,$2,$3)", [id(2), id(5), '{"ncm":"85176259"}']),
      ).rejects.toThrow("Item indisponível");
      await expect(
        db.query("SELECT fn_item_fiscal_ia_salvar($1,$2,$3)", [id(2), id(4), '{"ncm":"123"}']),
      ).rejects.toThrow("Código fiscal inválido");
      await expect(
        db.query("SELECT fn_item_fiscal_ia_salvar($1,$2,$3)", [id(2), id(6), '{"ncm":"85176259"}']),
      ).rejects.toThrow("Campo incompatível");
      await db.exec("UPDATE vw_menu_usuario_perfil SET can_update=false");
      await expect(
        db.query("SELECT fn_item_fiscal_ia_salvar($1,$2,$3)", [id(2), id(4), '{"cest":"2106400"}']),
      ).rejects.toThrow("Sem permissão de edição");
      expect(
        (
          await db.query(
            "SELECT has_function_privilege('anon','fn_item_fiscal_ia_autorizar(uuid)','EXECUTE') AS permitido",
          )
        ).rows,
      ).toEqual([{ permitido: false }]);
    } finally {
      await db.close();
    }
  }, 20000);
  it("preserva um campo que foi preenchido depois da análise e mantém RLS", async () => {
    const db = await setup();
    try {
      await db.exec(`UPDATE itens SET cest='9999999' WHERE id='${id(4)}'`);
      expect(
        (
          await db.query("SELECT fn_item_fiscal_ia_salvar($1,$2,$3) AS mud", [
            id(2),
            id(4),
            '{"cest":"2106400"}',
          ])
        ).rows,
      ).toEqual([{ mud: {} }]);
      expect(
        (await db.query("SELECT prosecdef FROM pg_proc WHERE proname='fn_item_fiscal_ia_salvar'"))
          .rows,
      ).toEqual([{ prosecdef: false }]);
    } finally {
      await db.close();
    }
  }, 20000);
});
