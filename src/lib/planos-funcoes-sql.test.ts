import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const login = (n: number | null) => db.query("SELECT set_config('test.uid',$1,false)", [n === null ? "" : id(n)]);
const lista = async (item: number) =>
  (await db.query<{ f: string }>("SELECT fn_item_funcoes($1) AS f", [id(item)])).rows.map((r) => r.f).sort();
const salvar = async (item: number, funcoes: number[]) =>
  Number((await db.query<{ n: unknown }>("SELECT fn_item_funcoes_salvar($1,$2::uuid[]) AS n", [id(item), funcoes.map(id)])).rows[0]?.n);

// Empresas: 1 ConectCon (Master 101, Administrador 102) · 2 Zipp (Administrador 103).
// Itens: 11 Blindagem Pro (recorrente, ConectCon) · 12 Câmera (produto) · 13 serviço recorrente da Zipp.
const DADOS = `
INSERT INTO empresas VALUES ('${id(1)}','ConectCon'),('${id(2)}','Zipp');
INSERT INTO perfil VALUES ('${id(90)}','Master',0),('${id(91)}','Administrador',1);
INSERT INTO usuarios VALUES ('${id(101)}','Master','m@x','${id(1)}','${id(90)}'),('${id(102)}','Adm','a@x','${id(1)}','${id(91)}'),
 ('${id(103)}','Zipp','z@x','${id(2)}','${id(91)}');
INSERT INTO funcoes VALUES ('${id(71)}','Espaços & Reservas','/condominios/espacos'),('${id(72)}','Documentos','/condominios/documentos'),
 ('${id(73)}','Chaves','/condominios/chaves');
INSERT INTO itens VALUES ('${id(11)}','${id(1)}','Serviço Recorrente','Blindagem Pro'),('${id(12)}','${id(1)}','Produto','Câmera'),
 ('${id(13)}','${id(2)}','Serviço Recorrente','Plano da Zipp');
`;

describe("Funções por serviço recorrente no PostgreSQL", () => {
  beforeAll(async () => {
    await db.exec(await readFile(new URL("../test/fixtures/planos-funcoes-schema.sql", import.meta.url), "utf8"));
    await db.exec(DADOS);
    const sql = await readFile(new URL("../../supabase/sql/conectcon-planos-funcoes.sql", import.meta.url), "utf8");
    await db.exec(sql);
    await db.exec(sql); // rodar de novo não quebra nem apaga
  }, 30000);
  afterAll(() => db.close());

  it("o Master grava as funções do plano e a lista nova substitui a anterior", async () => {
    await login(101);
    expect(await salvar(11, [71, 72])).toBe(2);
    expect(await lista(11)).toEqual([id(71), id(72)]);
    expect(await salvar(11, [72, 73])).toBe(2);
    expect(await lista(11)).toEqual([id(72), id(73)]);
  });

  it("ignora função que não existe e aceita o plano sem nenhuma função", async () => {
    await login(101);
    expect(await salvar(11, [72, 999])).toBe(1);
    expect(await salvar(11, [])).toBe(0);
    expect(await salvar(11, [71, 72, 73])).toBe(3);
  });

  it("quem não é Master não altera o pacote, nem o do próprio cadastro", async () => {
    await login(102);
    await expect(salvar(11, [71])).rejects.toThrow(/Master/);
    await login(103);
    await expect(salvar(13, [71])).rejects.toThrow(/Master/);
    await login(101);
    expect((await lista(11)).length).toBe(3);
  });

  it("só serviço recorrente libera funções", async () => {
    await login(101);
    await expect(salvar(12, [71])).rejects.toThrow(/recorrentes/);
    await expect(salvar(999, [71])).rejects.toThrow(/Salve o item/);
  });

  it("a empresa dona do item lê o pacote; outra empresa e visitante não", async () => {
    await login(102);
    expect((await lista(11)).length).toBe(3);
    await login(103);
    await expect(lista(11)).rejects.toThrow(/outra empresa/);
    await login(null);
    await expect(lista(11)).rejects.toThrow(/Entre no sistema/);
  });

  it("apagar o item ou a função leva o vínculo junto", async () => {
    await login(101);
    await db.query("DELETE FROM funcoes WHERE id = $1", [id(73)]);
    expect(await lista(11)).toEqual([id(71), id(72)]);
    await db.query("DELETE FROM itens WHERE id = $1", [id(11)]);
    expect(Number((await db.query<{ n: unknown }>("SELECT count(*) AS n FROM itens_funcoes")).rows[0]?.n)).toBe(0);
  });
});
