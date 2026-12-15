import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const HUB = "04b99b3f-d612-499e-992f-572efcf30017";
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const login = (n: number | null) => db.query("SELECT set_config('test.uid',$1,false)", [n === null ? "" : id(n)]);
const num = async (sql: string, args: unknown[] = []) => Number((await db.query<{ n: unknown }>(sql, args)).rows[0]?.n);
const um = async (sql: string, args: unknown[] = []) => (await db.query<{ v: string | null }>(sql, args)).rows[0]?.v ?? null;

// HUB ConectCon (Master 101, financeiro 102) · 2 GK (usuário 105 usa o Financeiro global) · 3 Zipp (sem perfis)
// 4 Condomínio Sol: cadastrado pela ConectCon, administrado pela GK (morador 106) · 5 condomínio de terceiros
// Perfis globais: 90 Master, 91 Administrador, 92 Financeiro, 93 Síndico, 94 Morador. Funções: 71 /perfil, 72 /financeiro.
const DADOS = `
INSERT INTO empresas VALUES ('${HUB}','ConectCon',null,null),('${id(2)}','GK',null,null),('${id(3)}','Zipp',null,null),
 ('${id(4)}','Condomínio Sol','${HUB}','${id(2)}'),('${id(5)}','Condomínio Alheio','${id(3)}','${id(3)}');
INSERT INTO perfil(id,descricao,ordem,vertical) VALUES ('${id(90)}','Master',0,'global'),('${id(91)}','Administrador',1,'geral'),
 ('${id(92)}','Financeiro',6,'geral'),('${id(93)}','Síndico',90,'condominio'),('${id(94)}','Morador',99,'condominio');
INSERT INTO funcoes VALUES ('${id(71)}','/perfil'),('${id(72)}','/financeiro');
INSERT INTO menu(perfil_id,funcoes_id,can_read,can_create,can_update,can_delete,status) VALUES
 ('${id(91)}','${id(71)}',true,true,true,true,true),('${id(91)}','${id(72)}',true,true,true,true,true),
 ('${id(92)}','${id(72)}',true,true,false,false,true),('${id(94)}','${id(72)}',true,false,false,false,true);
INSERT INTO usuarios VALUES ('${id(101)}','Master','m@x','${HUB}','${id(90)}'),('${id(102)}','Fin','f@x','${HUB}','${id(92)}'),
 ('${id(105)}','GK','g@x','${id(2)}','${id(92)}'),('${id(106)}','Morador','r@x','${id(4)}','${id(94)}');
INSERT INTO perfil_kanban(empresa_id,perfil_id,kanban_nome_id) VALUES ('${HUB}','${id(92)}','${id(801)}'),('${id(2)}','${id(92)}','${id(802)}');
`;

describe("Perfis por empresa no PostgreSQL", () => {
  beforeAll(async () => {
    await db.exec(await readFile(new URL("../test/fixtures/perfis-empresa-schema.sql", import.meta.url), "utf8"));
    await db.exec(DADOS);
    const sql = await readFile(new URL("../../supabase/sql/conectcon-perfis-por-empresa-padroes.sql", import.meta.url), "utf8");
    await login(null);
    await db.exec(sql);
    await db.exec(sql); // rodar de novo não duplica nada
  }, 30000);
  afterAll(() => db.close());

  it("os perfis da ConectCon mantêm o id, os usuários e as permissões", async () => {
    expect(await um("SELECT empresa_id::text v FROM perfil WHERE id=$1", [id(92)])).toBe(HUB);
    expect(await um("SELECT perfil_id::text v FROM usuarios WHERE id=$1", [id(102)])).toBe(id(92));
    expect(await num("SELECT count(*) n FROM menu WHERE perfil_id=$1", [id(91)])).toBe(2);
    expect(await um("SELECT perfil_id::text v FROM perfil_kanban WHERE kanban_nome_id=$1", [id(801)])).toBe(id(92));
  });

  it("cria um modelo de cada perfil, com as mesmas permissões e sem duplicar", async () => {
    expect(await num("SELECT count(*) n FROM perfil WHERE empresa_id IS NULL AND vertical='geral'")).toBe(2);
    expect(await num("SELECT count(*) n FROM menu m JOIN perfil p ON p.id=m.perfil_id WHERE p.empresa_id IS NULL AND p.descricao='Administrador'")).toBe(2);
    expect(await num("SELECT count(*) n FROM perfil WHERE empresa_id=$1", [HUB])).toBe(2);
  });

  it("Master e modelos de condomínio continuam sem empresa; o morador usa a cópia do condomínio dele", async () => {
    expect(await num("SELECT count(*) n FROM perfil WHERE id IN ($1,$2,$3) AND empresa_id IS NULL", [id(90), id(93), id(94)])).toBe(3);
    const doCond = await um("SELECT id::text v FROM perfil WHERE empresa_id=$1 AND descricao='Morador'", [id(4)]);
    expect(doCond).toBeTruthy();
    expect(await um("SELECT perfil_id::text v FROM usuarios WHERE id=$1", [id(106)])).toBe(doCond);
    expect(await num("SELECT count(*) n FROM menu WHERE perfil_id=$1 AND can_read", [doCond])).toBe(1);
    expect(await num("SELECT count(*) n FROM perfil WHERE empresa_id=$1", [id(4)])).toBe(1);
  });

  it("usuário de outra empresa passa a usar a cópia da empresa dele, inclusive no Kanban", async () => {
    const copia = await um("SELECT id::text v FROM perfil WHERE empresa_id=$1 AND descricao='Financeiro'", [id(2)]);
    expect(copia).toBeTruthy();
    expect(await um("SELECT perfil_id::text v FROM usuarios WHERE id=$1", [id(105)])).toBe(copia);
    expect(await um("SELECT perfil_id::text v FROM perfil_kanban WHERE kanban_nome_id=$1", [id(802)])).toBe(copia);
    expect(await num("SELECT count(*) n FROM menu WHERE perfil_id=$1 AND can_create", [copia])).toBe(1);
    expect(await num("SELECT count(*) n FROM perfil WHERE empresa_id=$1", [id(2)])).toBe(1);
  });

  it("importar traz os modelos que faltam uma única vez", async () => {
    await login(101);
    const r1 = (await db.query<{ r: { criados: number; existentes: number; nomes: string[] } }>("SELECT fn_perfis_importar_padroes($1,'geral') r", [id(3)])).rows[0]!.r;
    expect(r1).toMatchObject({ criados: 2, existentes: 0, nomes: ["Administrador", "Financeiro"] });
    expect(await num("SELECT count(*) n FROM menu m JOIN perfil p ON p.id=m.perfil_id WHERE p.empresa_id=$1", [id(3)])).toBe(3);
    const r2 = (await db.query<{ r: { criados: number; existentes: number } }>("SELECT fn_perfis_importar_padroes($1,'geral') r", [id(3)])).rows[0]!.r;
    expect(r2).toMatchObject({ criados: 0, existentes: 2 });
    expect(await num("SELECT count(*) n FROM perfil WHERE empresa_id=$1", [id(3)])).toBe(2);
  });

  it("condomínio importa só os modelos de condomínio que ainda não tem", async () => {
    await login(101);
    const r = (await db.query<{ r: { criados: number; existentes: number; nomes: string[] } }>("SELECT fn_perfis_importar_padroes($1,'condominio') r", [id(4)])).rows[0]!.r;
    expect(r).toMatchObject({ criados: 1, existentes: 1, nomes: ["Síndico"] });
    await expect(db.query("SELECT fn_perfis_importar_padroes($1,'tudo')", [id(4)])).rejects.toThrow(/Vertical/);
  });

  it("só o Master ou quem cria perfis na própria empresa importa, e nunca acima do seu nível", async () => {
    await login(105); // Financeiro da GK: sem acesso a /perfil
    await expect(db.query("SELECT fn_perfis_importar_padroes($1)", [id(2)])).rejects.toThrow(/Sem permissão/);
    await expect(db.query("SELECT fn_perfis_importar_padroes($1)", [id(3)])).rejects.toThrow(/Sem permissão/);
    await login(null);
    const fin = await um("SELECT id::text v FROM perfil WHERE empresa_id=$1 AND descricao='Financeiro'", [id(2)]);
    await db.query("INSERT INTO menu(perfil_id,funcoes_id,can_read,can_create) VALUES ($1,$2,true,true)", [fin, id(71)]);
    await login(105);
    const r = (await db.query<{ r: { criados: number; nomes: string[] } }>("SELECT fn_perfis_importar_padroes($1,'geral') r", [id(2)])).rows[0]!.r;
    expect(r).toMatchObject({ criados: 0 }); // Administrador (nível 1) fica fora para quem é nível 6
    await expect(db.query("SELECT fn_perfis_importar_padroes($1)", [id(3)])).rejects.toThrow(/Sem permissão/);
    // condomínio que a GK administra: pode; condomínio de terceiros: não
    await db.query("SELECT fn_perfis_importar_padroes($1,'condominio')", [id(4)]);
    await expect(db.query("SELECT fn_perfis_importar_padroes($1,'condominio')", [id(5)])).rejects.toThrow(/Sem permissão/);
  });

  it("permissões: cada empresa altera só as dos seus perfis e dos condomínios que administra; o Master, todas", async () => {
    await login(105);
    const meu = await um("SELECT id::text v FROM perfil WHERE empresa_id=$1 AND descricao='Financeiro'", [id(2)]);
    await db.query("UPDATE menu SET can_delete=true WHERE perfil_id=$1", [meu]);
    await expect(db.query("UPDATE menu SET can_delete=true WHERE perfil_id=$1", [id(92)])).rejects.toThrow(/Master/);
    await expect(db.query("UPDATE menu SET can_read=false WHERE perfil_id=$1", [id(94)])).rejects.toThrow(/Master/);
    const doCond = await um("SELECT id::text v FROM perfil WHERE empresa_id=$1 AND descricao='Morador'", [id(4)]);
    await db.query("UPDATE menu SET can_create=true WHERE perfil_id=$1", [doCond]);
    expect(await num("SELECT count(*) n FROM menu WHERE perfil_id=$1 AND can_create", [id(94)])).toBe(0); // modelo intacto
    await login(106); // o morador não mexe nas permissões de outra empresa nem dos modelos
    await expect(db.query("UPDATE menu SET can_delete=true WHERE perfil_id=$1", [meu])).rejects.toThrow(/Master/);
    await login(105);
    await expect(db.query("INSERT INTO menu(perfil_id,funcoes_id,can_read) VALUES ($1,$2,true)", [id(93), id(71)])).rejects.toThrow(/Master/);
    // a alteração da GK não chegou à ConectCon nem ao modelo
    expect(await num("SELECT count(*) n FROM menu WHERE perfil_id=$1 AND can_delete", [id(92)])).toBe(0);
    await login(101);
    await db.query("UPDATE menu SET can_read=true WHERE perfil_id=$1", [id(94)]);
  });

  it("excluir um perfil próprio ou uma função não é barrado pela trava", async () => {
    await login(105);
    const meu = await um("SELECT id::text v FROM perfil WHERE empresa_id=$1 AND descricao='Financeiro'", [id(2)]);
    await db.query("INSERT INTO perfil(id,descricao,ordem,empresa_id) VALUES ($1,'Temp',7,$2)", [id(95), id(2)]);
    await db.query("INSERT INTO menu(perfil_id,funcoes_id,can_read) VALUES ($1,$2,true)", [id(95), id(72)]);
    await db.query("DELETE FROM perfil WHERE id=$1", [id(95)]);
    expect(await num("SELECT count(*) n FROM menu WHERE perfil_id=$1", [id(95)])).toBe(0);
    await db.query("DELETE FROM funcoes WHERE id=$1", [id(72)]);
    expect(await num("SELECT count(*) n FROM menu WHERE funcoes_id=$1", [id(72)])).toBe(0);
    expect(meu).toBeTruthy();
  });

  it("usuário novo recebe o perfil da própria empresa mesmo quando escolhem o de outra", async () => {
    await login(101);
    await db.query("INSERT INTO usuarios VALUES ($1,'Novo','n@x',$2,$3)", [id(107), id(3), id(91)]); // Administrador da ConectCon
    const daZipp = await um("SELECT id::text v FROM perfil WHERE empresa_id=$1 AND descricao='Administrador'", [id(3)]);
    expect(await um("SELECT perfil_id::text v FROM usuarios WHERE id=$1", [id(107)])).toBe(daZipp);
    await db.query("INSERT INTO usuarios VALUES ($1,'Sind','s@x',$2,$3)", [id(108), id(5), id(93)]); // modelo Síndico
    const sindico = await um("SELECT id::text v FROM perfil WHERE empresa_id=$1 AND descricao='Síndico'", [id(5)]);
    expect(sindico).toBeTruthy();
    expect(await um("SELECT perfil_id::text v FROM usuarios WHERE id=$1", [id(108)])).toBe(sindico);
  });

  it("o perfil Morador não pode ser renomeado pela tela", async () => {
    await login(101);
    const doCond = await um("SELECT id::text v FROM perfil WHERE empresa_id=$1 AND descricao='Morador'", [id(4)]);
    await expect(db.query("UPDATE perfil SET descricao='Residente' WHERE id=$1", [doCond])).rejects.toThrow(/Morador/);
    await db.query("UPDATE perfil SET ordem=98 WHERE id=$1", [doCond]);
  });
});
