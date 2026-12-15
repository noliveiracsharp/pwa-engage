import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const login = (n: number | null) => db.query("SELECT set_config('test.uid',$1,false)", [n === null ? "" : id(n)]);
const salvar = (item: number, exibir: boolean, resumo = "") =>
  db.query("SELECT fn_item_site_salvar($1,$2,$3)", [id(item), exibir, resumo]);
const site = async () => (await db.query<{ nome: string; resumo: string; valor: string }>("SELECT nome, resumo, valor FROM fn_site_planos()")).rows;

// Itens da ConectCon: 11 Blindagem Pro (R$ 899) · 12 Câmera (produto) · 14 Blindagem Core (R$ 499) · 15 recorrente inativo.
// Master 101 e Administrador 102 da ConectCon.
const DADOS = `
ALTER TABLE itens ADD COLUMN preco_venda numeric, ADD COLUMN status boolean DEFAULT true, ADD COLUMN observacoes text;
INSERT INTO empresas VALUES ('${id(1)}','ConectCon');
INSERT INTO perfil VALUES ('${id(90)}','Master',0),('${id(91)}','Administrador',1);
INSERT INTO usuarios VALUES ('${id(101)}','Master','m@x','${id(1)}','${id(90)}'),('${id(102)}','Adm','a@x','${id(1)}','${id(91)}');
INSERT INTO itens VALUES ('${id(11)}','${id(1)}','Serviço Recorrente','Blindagem Pro',899,true,'nota interna'),
 ('${id(12)}','${id(1)}','Produto','Câmera',300,true,NULL),('${id(14)}','${id(1)}','Serviço Recorrente','Blindagem Core',499,true,NULL),
 ('${id(15)}','${id(1)}','Serviço Recorrente','Plano antigo',99,false,NULL);
`;

describe("Serviços recorrentes na página inicial", () => {
  beforeAll(async () => {
    await db.exec(await readFile(new URL("../test/fixtures/planos-funcoes-schema.sql", import.meta.url), "utf8"));
    await db.exec(DADOS);
    const sql = await readFile(new URL("../../supabase/sql/conectcon-planos-site.sql", import.meta.url), "utf8");
    await db.exec(sql);
    await db.exec(sql); // rodar de novo não quebra nem apaga
  }, 30000);
  afterAll(() => db.close());

  it("o site só mostra o que o Master marcou, do mais barato ao mais caro", async () => {
    await login(null);
    expect(await site()).toEqual([]);
    await login(101);
    await salvar(11, true, "  Proteção completa do condomínio  ");
    await salvar(14, true);
    await login(null);
    expect(await site()).toEqual([
      { nome: "Blindagem Core", resumo: "", valor: "499" },
      { nome: "Blindagem Pro", resumo: "Proteção completa do condomínio", valor: "899" },
    ]);
  });

  it("serviço inativo some do site e desmarcar retira o serviço", async () => {
    await login(101);
    await salvar(15, true);
    await salvar(14, false);
    await login(null);
    expect((await site()).map((p) => p.nome)).toEqual(["Blindagem Pro"]);
  });

  it("só o Master escolhe, e só serviço recorrente pode aparecer", async () => {
    await login(102);
    await expect(salvar(14, true)).rejects.toThrow(/Master/);
    await login(101);
    await expect(salvar(12, true)).rejects.toThrow(/recorrentes/);
  });

  it("o visitante não lê a tabela nem o cadastro do item", async () => {
    const acesso = await db.query<{ t: boolean; f: boolean }>(
      "SELECT has_table_privilege('anon','public.itens_site','SELECT') AS t, has_function_privilege('anon','public.fn_item_site(uuid)','EXECUTE') AS f",
    );
    expect(acesso.rows[0]).toEqual({ t: false, f: false });
  });
});
