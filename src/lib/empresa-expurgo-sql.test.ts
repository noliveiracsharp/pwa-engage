import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const login = (n: number | null) => db.query("SELECT set_config('test.uid',$1,false)", [n === null ? "" : id(n)]);
const num = async (sql: string, args: unknown[] = []) => Number((await db.query<{ n: unknown }>(sql, args)).rows[0]?.n);
type Diag = {
  bloqueios: string[]; usuarios: number; logins: number; cadastros: { total: number; nomes: string[] };
  operacional: { tabela: string; qtd: number }[];
  vinculos: { tabela: string; coluna: string; empresa: string | null; qtd: number; valor: number | null; acao: string }[];
};

// 1 ConectCon (Master 101) · 2 Zipp (usuário 102) · 3 condomínio criado pela Zipp (morador 103)
// 4 condomínio da ConectCon administrado pela Zipp · 5 GK (outra operadora, usuário 105)
const DADOS = `
TRUNCATE auth.users, empresas, perfil, usuarios, financeiro_titulos, financeiro_baixas, atendimentos, kanban_cards,
  auditoria_logs, cond_unidades, cond_unidades_vinculos, cond_chaves, plano_contas, empresas_expurgos CASCADE;
INSERT INTO empresas(id,nome,cnpj_cpf,is_tenant,empresa_pai_id,administradora_id) VALUES
 ('${id(1)}','ConectCon','1',true,null,null),('${id(2)}','Zipp Imobiliaria','2',true,null,null),
 ('${id(5)}','GK','5',true,null,null);
INSERT INTO empresas(id,nome,cnpj_cpf,is_tenant,empresa_pai_id,administradora_id) VALUES
 ('${id(3)}','Condomínio da Zipp','3',false,'${id(2)}','${id(2)}'),('${id(4)}','Condomínio ConectCon','4',false,'${id(1)}','${id(2)}');
INSERT INTO perfil VALUES ('${id(90)}','Master',0,null),('${id(91)}','Administrador',1,null),('${id(92)}','Perfil Zipp',5,'${id(2)}');
INSERT INTO usuarios VALUES ('${id(101)}','Master','m@x','${id(1)}','${id(90)}'),('${id(102)}','Zipp','z@x','${id(2)}','${id(92)}'),
 ('${id(103)}','Morador','r@x','${id(3)}','${id(91)}'),('${id(105)}','GK','g@x','${id(5)}','${id(91)}');
INSERT INTO auth.users(id,email) VALUES ('${id(101)}','m@x'),('${id(102)}','z@x'),('${id(103)}','r@x'),('${id(105)}','g@x');
INSERT INTO financeiro_titulos VALUES ('${id(201)}','${id(1)}','${id(2)}',100,'${id(101)}'),('${id(202)}','${id(2)}','${id(3)}',50,'${id(102)}'),
 ('${id(205)}','${id(5)}',null,70,'${id(105)}');
INSERT INTO financeiro_baixas VALUES ('${id(301)}','${id(201)}',100),('${id(302)}','${id(202)}',50),('${id(305)}','${id(205)}',70);
INSERT INTO atendimentos VALUES ('${id(401)}','${id(1)}','${id(2)}','${id(101)}'),('${id(402)}','${id(2)}',null,'${id(102)}');
INSERT INTO kanban_cards VALUES ('${id(501)}','${id(2)}','Zipp'),('${id(505)}','${id(5)}','GK');
INSERT INTO cond_unidades VALUES ('${id(601)}','${id(3)}','101'),('${id(604)}','${id(4)}','201');
INSERT INTO cond_unidades_vinculos VALUES ('${id(701)}','${id(601)}','${id(103)}');
INSERT INTO plano_contas VALUES ('${id(801)}','${id(2)}',null),('${id(802)}','${id(2)}','${id(801)}');
`;

describe("Expurgo de empresa no PostgreSQL", () => {
  beforeAll(async () => {
    await db.exec(await readFile(new URL("../test/fixtures/empresa-expurgo-schema.sql", import.meta.url), "utf8"));
    const sql = await readFile(new URL("../../supabase/sql/conectcon-empresa-expurgo.sql", import.meta.url), "utf8");
    await db.exec(sql);
    await db.exec(sql);
  }, 30000);
  beforeEach(async () => { await db.exec(DADOS); await login(101); });
  afterAll(() => db.close());

  it("só o perfil Master consulta, inativa ou expurga", async () => {
    await login(105);
    await expect(db.query("SELECT fn_empresa_expurgo_diagnostico($1)", [id(2)])).rejects.toThrow(/Master/);
    await expect(db.query("SELECT fn_empresa_situacao($1,false)", [id(2)])).rejects.toThrow(/Master/);
    await expect(db.query("SELECT fn_empresa_expurgar($1,'total','Zipp Imobiliaria')", [id(2)])).rejects.toThrow(/Master/);
    expect(await num("SELECT count(*) n FROM usuarios")).toBe(4);
  });

  it("diagnóstico separa os dados da empresa do faturamento de outras empresas", async () => {
    const d = (await db.query<{ d: Diag }>("SELECT fn_empresa_expurgo_diagnostico($1) d", [id(2)])).rows[0]!.d;
    expect(d.bloqueios).toEqual([]);
    expect(d.cadastros).toEqual({ total: 1, nomes: ["Condomínio da Zipp"] });
    expect(d.usuarios).toBe(2);
    expect(d.logins).toBe(2);
    const op = Object.fromEntries(d.operacional.map((o) => [o.tabela, o.qtd]));
    expect(op).toMatchObject({ financeiro_titulos: 1, kanban_cards: 1, cond_unidades: 1, usuarios: 2, plano_contas: 2, perfil: 1 });
    const titulo = d.vinculos.find((v) => v.tabela === "financeiro_titulos");
    expect(titulo).toMatchObject({ coluna: "parceiro_id", empresa: "ConectCon", qtd: 1, acao: "apagar" });
    expect(Number(titulo?.valor)).toBe(100);
    expect(d.vinculos.find((v) => v.tabela === "atendimentos")).toMatchObject({ qtd: 1, acao: "desvincular" });
    expect(d.vinculos.find((v) => v.tabela === "empresas" && v.coluna === "administradora_id")).toMatchObject({ qtd: 1 });
  });

  it("exige o nome exato e protege a empresa do próprio Master", async () => {
    await expect(db.query("SELECT fn_empresa_expurgar($1,'operacional','Zipp')", [id(2)])).rejects.toThrow(/não confere/);
    await expect(db.query("SELECT fn_empresa_expurgar($1,'total','ConectCon')", [id(1)])).rejects.toThrow(/próprio usuário/);
    await expect(db.query("SELECT fn_empresa_situacao($1,false)", [id(1)])).rejects.toThrow(/próprio usuário/);
    expect(await num("SELECT count(*) n FROM empresas")).toBe(5);
  });

  it("expurgo operacional apaga os dados e mantém cadastro e faturamento", async () => {
    await db.query("SELECT fn_empresa_expurgar($1,'operacional',' zipp imobiliaria ')", [id(2)]);
    // dados da Zipp e do condomínio que ela criou
    expect(await num("SELECT count(*) n FROM financeiro_titulos WHERE empresa_id=$1", [id(2)])).toBe(0);
    expect(await num("SELECT count(*) n FROM financeiro_baixas WHERE id=$1", [id(302)])).toBe(0);
    expect(await num("SELECT count(*) n FROM kanban_cards WHERE empresa_id=$1", [id(2)])).toBe(0);
    expect(await num("SELECT count(*) n FROM plano_contas")).toBe(0);
    expect(await num("SELECT count(*) n FROM usuarios WHERE id IN ($1,$2)", [id(102), id(103)])).toBe(0);
    expect(await num("SELECT count(*) n FROM auth.users WHERE id IN ($1,$2)", [id(102), id(103)])).toBe(0);
    expect(await num("SELECT count(*) n FROM empresas WHERE id=$1", [id(3)])).toBe(0);
    expect(await num("SELECT count(*) n FROM cond_unidades_vinculos")).toBe(0);
    expect(await num("SELECT count(*) n FROM perfil WHERE id=$1", [id(92)])).toBe(0);
    // faturamento da ConectCon contra a Zipp e o cadastro como cliente continuam
    expect(await num("SELECT count(*) n FROM financeiro_titulos WHERE id=$1 AND parceiro_id=$2", [id(201), id(2)])).toBe(1);
    expect(await num("SELECT count(*) n FROM financeiro_baixas WHERE id=$1", [id(301)])).toBe(1);
    expect(await num("SELECT count(*) n FROM atendimentos WHERE id=$1 AND empresa_cliente_id=$2", [id(401), id(2)])).toBe(1);
    expect(await num("SELECT count(*) n FROM empresas WHERE id=$1 AND is_tenant=false AND is_cliente AND empresa_pai_id=$2", [id(2), id(1)])).toBe(1);
    expect(await num("SELECT count(*) n FROM empresas WHERE id=$1 AND administradora_id=$2", [id(4), id(2)])).toBe(1);
    // outra operadora intacta, sem rastro de auditoria e com as travas religadas
    expect(await num("SELECT count(*) n FROM financeiro_titulos WHERE empresa_id=$1", [id(5)])).toBe(1);
    expect(await num("SELECT count(*) n FROM usuarios WHERE id IN ($1,$2)", [id(101), id(105)])).toBe(2);
    expect(await num("SELECT count(*) n FROM auditoria_logs")).toBe(0);
    await expect(db.query("DELETE FROM kanban_cards WHERE id=$1", [id(505)])).rejects.toThrow(/protegido/);
    expect(await num("SELECT count(*) n FROM empresas_expurgos WHERE alvo_id=$1 AND modo='operacional' AND executado_por=$2", [id(2), id(101)])).toBe(1);
  });

  it("expurgo total apaga também o faturamento e o cadastro", async () => {
    const r = (await db.query<{ r: { tabelas: { tabela: string; acao: string; qtd: number }[]; logins: number } }>(
      "SELECT fn_empresa_expurgar($1,'total','Zipp Imobiliaria') r", [id(2)])).rows[0]!.r;
    expect(r.logins).toBe(2);
    expect(await num("SELECT count(*) n FROM empresas WHERE id IN ($1,$2)", [id(2), id(3)])).toBe(0);
    expect(await num("SELECT count(*) n FROM financeiro_titulos")).toBe(1);
    expect(await num("SELECT count(*) n FROM financeiro_baixas")).toBe(1);
    expect(await num("SELECT count(*) n FROM atendimentos WHERE id=$1 AND empresa_cliente_id IS NULL", [id(401)])).toBe(1);
    expect(await num("SELECT count(*) n FROM empresas WHERE id=$1 AND administradora_id IS NULL", [id(4)])).toBe(1);
    expect(await num("SELECT count(*) n FROM empresas")).toBe(3);
    expect(r.tabelas.find((t) => t.tabela === "financeiro_titulos" && t.acao === "apagado")?.qtd).toBe(2);
  });

  it("interrompe e desfaz tudo quando outra empresa depende dos dados, salvo confirmação", async () => {
    await db.query("INSERT INTO cond_chaves VALUES ($1,$2,$3)", [id(901), id(4), id(102)]);
    await expect(db.query("SELECT fn_empresa_expurgar($1,'operacional','Zipp Imobiliaria')", [id(2)]))
      .rejects.toMatchObject({ code: "EX001", message: expect.stringMatching(/Condomínio ConectCon/) });
    expect(await num("SELECT count(*) n FROM usuarios")).toBe(4);
    expect(await num("SELECT count(*) n FROM financeiro_titulos")).toBe(3);
    await expect(db.query("DELETE FROM kanban_cards WHERE id=$1", [id(501)])).rejects.toThrow(/protegido/);
    await db.query("SELECT fn_empresa_expurgar($1,'operacional','Zipp Imobiliaria',true)", [id(2)]);
    expect(await num("SELECT count(*) n FROM cond_chaves")).toBe(0);
    expect(await num("SELECT count(*) n FROM usuarios")).toBe(2);
  });

  it("bloqueia empresa com usuário Master ou com operadoras filiais", async () => {
    await db.query("UPDATE usuarios SET perfil_id=$1 WHERE id=$2", [id(90), id(102)]);
    await expect(db.query("SELECT fn_empresa_expurgar($1,'total','Zipp Imobiliaria')", [id(2)])).rejects.toThrow(/perfil Master/);
    await db.query("UPDATE usuarios SET perfil_id=$1 WHERE id=$2", [id(92), id(102)]);
    await db.query("UPDATE empresas SET empresa_pai_id=$1 WHERE id=$2", [id(2), id(5)]);
    await expect(db.query("SELECT fn_empresa_expurgar($1,'total','Zipp Imobiliaria')", [id(2)])).rejects.toThrow(/operadora/);
  });

  it("inativar bloqueia os logins sem apagar nada e reativar libera", async () => {
    await db.query("SELECT fn_empresa_situacao($1,false)", [id(2)]);
    expect(await num("SELECT count(*) n FROM empresas WHERE id=$1 AND status=false", [id(2)])).toBe(1);
    expect(await num("SELECT count(*) n FROM auth.users WHERE banned_until IS NOT NULL")).toBe(1);
    expect(await num("SELECT count(*) n FROM financeiro_titulos")).toBe(3);
    await db.query("SELECT fn_empresa_situacao($1,true)", [id(2)]);
    expect(await num("SELECT count(*) n FROM auth.users WHERE banned_until IS NOT NULL")).toBe(0);
    expect(await num("SELECT count(*) n FROM empresas WHERE id=$1 AND status", [id(2)])).toBe(1);
  });
});
