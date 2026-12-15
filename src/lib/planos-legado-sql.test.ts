import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const ler = (caminho: string) => readFile(new URL(caminho, import.meta.url), "utf8");

// Empresas: 1 ConectCon (usuário 101, plano Start com cota 0) · 2 Zipp (usuário 102, chave própria de IA).
// Funções: 71 Documentos · 81 /admin/planos (pai de 82 e de 84) · 82 /admin/modulos · 83 /admin/clientes · 84 /admin/versoes.
const DADOS = `
INSERT INTO empresas VALUES ('${id(1)}','ConectCon'),('${id(2)}','Zipp');
INSERT INTO perfil VALUES ('${id(90)}','Master',0);
INSERT INTO usuarios VALUES ('${id(101)}','Master','${id(1)}','${id(90)}'),('${id(102)}','Zipp','${id(2)}','${id(90)}');
INSERT INTO funcoes VALUES ('${id(71)}','Documentos','/condominios/documentos',NULL,true),('${id(81)}','Planos','/admin/planos',NULL,true),
 ('${id(82)}','Módulos','/admin/modulos','${id(81)}',true),('${id(83)}','Gestão de Clientes','/admin/clientes',NULL,true),
 ('${id(84)}','Versões','/admin/versoes','${id(81)}',true);
INSERT INTO menu (perfil_id, funcao_id, can_read) VALUES ('${id(90)}','${id(71)}',true),('${id(90)}','${id(81)}',true),
 ('${id(90)}','${id(83)}',true),('${id(90)}','${id(84)}',true);
INSERT INTO itens VALUES ('${id(11)}','${id(1)}','Serviço Recorrente','Blindagem Pro');
INSERT INTO itens_funcoes VALUES ('${id(11)}','${id(71)}'),('${id(11)}','${id(83)}');
INSERT INTO planos_base VALUES ('${id(31)}','Atende Start',false,0);
INSERT INTO modulos_adicionais VALUES ('${id(41)}','Projetos');
INSERT INTO modulos_funcoes VALUES ('${id(41)}','${id(71)}');
INSERT INTO empresas_assinaturas VALUES ('${id(51)}','${id(1)}','${id(31)}');
INSERT INTO empresas_assinaturas_modulos VALUES ('${id(51)}','${id(41)}');
INSERT INTO empresas_ia_config (empresa_id, modo, chave) VALUES ('${id(2)}','propria','sk-zipp');
`;

async function montar(extra = "") {
  const db = new PGlite();
  await db.exec(await ler("../test/fixtures/planos-legado-schema.sql"));
  await db.exec(DADOS + extra);
  return db;
}
const script = () => ler("../../supabase/sql/conectcon-planos-legado-remover.sql");
const existe = async (db: PGlite, tabela: string) =>
  (await db.query<{ t: string | null }>("SELECT to_regclass($1)::text AS t", [`public.${tabela}`])).rows[0]?.t != null;
const autorizar = async (db: PGlite, usuario: number) => {
  await db.query("SELECT set_config('test.uid',$1,false)", [id(usuario)]);
  return (await db.query<{ r: Record<string, unknown> }>("SELECT ia_autorizar('controller') AS r")).rows[0]?.r ?? {};
};

describe("Remoção do cadastro antigo de planos e assinaturas", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await montar(`INSERT INTO faturas (assinatura_id, empresa_id, valor) VALUES ('${id(51)}','${id(1)}',299);`);
    expect((await autorizar(db, 101))["permitido"]).toBe(false); // antes: barrado pela cota do plano antigo
    const sql = await script();
    await db.exec(sql);
    await db.exec(sql); // rodar de novo não quebra
  }, 60000);
  afterAll(() => db.close());

  it("apaga as cinco tabelas e a rotina de listagem delas", async () => {
    for (const t of ["planos_base", "modulos_adicionais", "modulos_funcoes", "empresas_assinaturas", "empresas_assinaturas_modulos"]) {
      expect(await existe(db, t)).toBe(false);
    }
    const n = await db.query<{ n: unknown }>("SELECT count(*) AS n FROM pg_proc WHERE proname = 'fn_lista_planos_base'");
    expect(Number(n.rows[0]?.n)).toBe(0);
  });

  it("a IA continua liberada sem o plano antigo e a chave própria segue na frente", async () => {
    const plataforma = await autorizar(db, 101);
    expect(plataforma).toMatchObject({ permitido: true, origem: "plataforma" });
    expect(await autorizar(db, 102)).toMatchObject({ permitido: true, origem: "propria", chave: "sk-zipp" });
    const uso = await db.query<{ n: unknown }>("SELECT count(*) AS n FROM ia_uso WHERE empresa_id = $1", [id(1)]);
    expect(Number(uso.rows[0]?.n)).toBe(1);
  });

  it("remove só as funções das telas apagadas, com as permissões, e preserva o resto", async () => {
    const paths = (await db.query<{ path: string }>("SELECT path FROM funcoes ORDER BY path")).rows.map((r) => r.path);
    expect(paths).toEqual(["/admin/versoes", "/condominios/documentos"]);
    const versoes = await db.query<{ pai: string | null }>("SELECT funcoes_pai_id AS pai FROM funcoes WHERE id = $1", [id(84)]);
    expect(versoes.rows[0]?.pai).toBeNull(); // filha de tela removida vira item de primeiro nível
    const menu = (await db.query<{ f: string }>("SELECT funcao_id AS f FROM menu ORDER BY 1")).rows.map((r) => r.f);
    expect(menu).toEqual([id(71), id(84)]);
    const pacote = (await db.query<{ f: string }>("SELECT funcao_id AS f FROM itens_funcoes")).rows.map((r) => r.f);
    expect(pacote).toEqual([id(71)]);
  });

  it("faturas com registros é mantida e aceita lançamento sem depender da assinatura", async () => {
    expect(await existe(db, "faturas")).toBe(true);
    await db.query("INSERT INTO faturas (valor) VALUES (10)");
    expect(Number((await db.query<{ n: unknown }>("SELECT count(*) AS n FROM faturas")).rows[0]?.n)).toBe(2);
  });

  it("o resumo final não aponta nenhuma rotina citando o cadastro antigo", async () => {
    const r = await db.query<{ item: string }>("SELECT item FROM _legado_resumo WHERE item = 'revisar rotina'");
    expect(r.rows).toEqual([]);
  });

  it("faturas vazia é apagada junto", async () => {
    const outro = await montar();
    await outro.exec(await script());
    expect(await existe(outro, "faturas")).toBe(false);
    await outro.close();
  }, 60000);
});
