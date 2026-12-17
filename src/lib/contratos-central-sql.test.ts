import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CentralContratos } from "./contratos-central";
import type { Contratacao } from "./rescisao";

const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
// Empresas 1 (ConectCon) e 9 (outra). Clientes 2 (da 1) e 8 (da 9). Itens da 1: 11 Core, 12 Smart Shield (recorrentes), 13 Câmera (produto); da 9: 19.
const emp = id(1), outra = id(9), cli = id(2), cliOutra = id(8), oferta = id(40);
/** Usuário logado na empresa indicada (a função de escopo só libera a própria empresa). */
const logar = (empresa: string) => db.exec(`SELECT set_config('test.empresa','${empresa}',false)`);
const central = async (cliente = cli, empresa = emp) =>
  (await db.query<{ d: CentralContratos }>("SELECT fn_contratos_central($1,$2) d", [cliente, empresa])).rows[0]!.d;
const salvar = (itens: unknown, dados: Record<string, unknown> = { numero: "CT-2023", inicio: "2023-03-01", vigencia_meses: 36, aviso_dias: 60 }, cliente = cli, empresa = emp) =>
  db.query("SELECT fn_contrato_legado_salvar($1,$2,$3,$4) d", [cliente, JSON.stringify(dados), JSON.stringify(itens), empresa]);
const contratacoes = async () =>
  (await db.query<{ d: { contratacoes: Contratacao[] } }>("SELECT fn_contrato_cliente_ver($1,$2) d", [cli, emp])).rows[0]!.d.contratacoes;

describe("Central de contratos — SQL reaplicável", () => {
  beforeAll(async () => {
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE FUNCTION cond_atend_eh_gestor(c uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
      CREATE SCHEMA auth; CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${id(3)}'::uuid $$;
      CREATE FUNCTION fin_rpc_empresa(e uuid) RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT CASE WHEN e IS NULL OR e::text = current_setting('test.empresa', true) THEN nullif(current_setting('test.empresa', true), '')::uuid END $$;
      CREATE TABLE empresas(id uuid PRIMARY KEY, nome_fantasia text); CREATE TABLE parceiros(id uuid PRIMARY KEY, empresa_id uuid);
      CREATE TABLE kanban_etapas(id uuid PRIMARY KEY, descricao text, etapa_ganha boolean);
      CREATE TABLE itens(id uuid PRIMARY KEY, empresa_id uuid, tipo text, descricao text, status boolean DEFAULT true, preco_venda numeric);
      CREATE TABLE orcamentos(id uuid PRIMARY KEY, empresa_id uuid, parceiro_id uuid, numero text, created_at timestamptz DEFAULT now(), situacao text, kanban_etapa_id uuid, total_recorrente numeric, total_liquido numeric, dt_primeiro_faturamento date, vigencia_meses int, taxa_instalacao numeric, prazo_indeterminado boolean);
      CREATE TABLE orcamento_itens(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), orcamento_id uuid, item_id uuid, descricao text, quantidade numeric, total_linha numeric, natureza text);
      CREATE TABLE financeiro_titulos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, parceiro_id uuid, tipo text, status text, descricao text, categoria text, vencimento date, valor numeric, valor_pago numeric DEFAULT 0, origem_tipo text, origem_id uuid, parcela_n int);
      INSERT INTO empresas VALUES ('${emp}','ConectCon'),('${outra}','Outra'),('${cli}','Cliente'),('${cliOutra}','Cliente da Outra');
      INSERT INTO parceiros VALUES ('${cli}','${emp}'),('${cliOutra}','${outra}');
      INSERT INTO itens VALUES ('${id(11)}','${emp}','Serviço Recorrente','Core',true,1500),('${id(12)}','${emp}','Serviço Recorrente','Smart Shield',true,997),
        ('${id(13)}','${emp}','Produto','Câmera',true,300),('${id(14)}','${emp}','Serviço Recorrente','Inativo',false,10),('${id(19)}','${outra}','Serviço Recorrente','Da Outra',true,50);
      INSERT INTO orcamentos(id,empresa_id,parceiro_id,numero,situacao,total_recorrente,total_liquido,dt_primeiro_faturamento,vigencia_meses) VALUES
        ('${oferta}','${emp}','${cli}','#2026-0021','Ativação',2497,600,'2026-11-05',36);
      INSERT INTO orcamento_itens(orcamento_id,item_id,descricao,quantidade,total_linha,natureza) VALUES
        ('${oferta}','${id(13)}','Câmera',2,600,'produto'),('${oferta}','${id(11)}','Core',1,1500,'recorrente'),('${oferta}','${id(12)}',NULL,1,997,'recorrente');`);
    await db.exec(await readFile(new URL("../../supabase/sql/conectcon-rescisao-contratual.sql", import.meta.url), "utf8"));
    await db.exec(await readFile(new URL("../../supabase/sql/conectcon-rescisao-contratacoes.sql", import.meta.url), "utf8"));
    const sql = await readFile(new URL("../../supabase/sql/conectcon-contratos-central.sql", import.meta.url), "utf8");
    await db.exec(sql);
    await db.exec(sql); // rodar de novo não quebra nem duplica
    await logar(emp);
  }, 30000);
  afterAll(() => db.close());

  it("mostra os itens da Oferta (recorrentes primeiro) e só o catálogo de serviços recorrentes ativos da empresa", async () => {
    const c = await central();
    expect(c.empresa_id).toBe(emp);
    expect(c.itens[oferta]!.map((i) => [i.descricao, i.valor, i.recorrente])).toEqual([["Core", 1500, true], ["Smart Shield", 997, true], ["Câmera", 600, false]]);
    expect(c.itens["legado"]).toBeUndefined();
    expect(c.catalogo).toEqual([{ id: id(11), descricao: "Core", valor: 1500 }, { id: id(12), descricao: "Smart Shield", valor: 997 }]);
  });

  it("grava o contrato anterior com a data informada e a mensalidade pela soma dos serviços", async () => {
    await salvar([{ item_id: id(11), valor: 1200 }, { item_id: id(12), valor: 800.5 }]);
    const legado = (await contratacoes()).find((c) => !c.oferta_id)!;
    expect(legado).toMatchObject({ numero: "CT-2023", inicio: "2023-03-01", vigencia_meses: 36, aviso_dias: 60, mensalidade: 2000.5, apto: true });
    expect((await central()).itens["legado"]!.map((i) => [i.descricao, i.valor])).toEqual([["Core", 1200], ["Smart Shield", 800.5]]);
    // Salvar de novo substitui os serviços, sem duplicar.
    await salvar([{ item_id: id(12), valor: 900 }]);
    expect((await central()).itens["legado"]!.map((i) => [i.descricao, i.valor])).toEqual([["Smart Shield", 900]]);
    expect((await contratacoes()).find((c) => !c.oferta_id)!.mensalidade).toBe(900);
  });

  it("recusa serviço de outra empresa, produto, repetido, sem valor, sem itens e sem data", async () => {
    await expect(salvar([{ item_id: id(19), valor: 10 }])).rejects.toThrow(/não é um serviço recorrente desta empresa/);
    await expect(salvar([{ item_id: id(13), valor: 10 }])).rejects.toThrow(/não é um serviço recorrente desta empresa/);
    await expect(salvar([{ item_id: id(11), valor: 1 }, { item_id: id(11), valor: 2 }])).rejects.toThrow(/mais de uma vez/);
    await expect(salvar([{ item_id: id(11), valor: 0 }])).rejects.toThrow(/maior que zero/);
    await expect(salvar([])).rejects.toThrow(/ao menos um serviço/);
    await expect(salvar([{ item_id: id(11), valor: 5 }], { numero: "X" })).rejects.toThrow(/data de início/);
    expect((await central()).itens["legado"]).toHaveLength(1); // nada foi alterado pelas tentativas
  });

  it("quem é de outra empresa não lê nem grava contratos deste cliente", async () => {
    await logar(outra);
    try {
      await expect(central()).rejects.toThrow(/Sem permissão/);
      await expect(central(cli, outra)).rejects.toThrow(/Sem permissão/);
      await expect(salvar([{ item_id: id(19), valor: 10 }], undefined, cli, outra)).rejects.toThrow(/Sem permissão/);
      await expect(db.query("SELECT fn_contrato_arquivo_salvar($1,'legado',$2,'c.pdf',10,$3)", [cli, `${emp}/${cli}/legado-1.pdf`, emp])).rejects.toThrow(/Sem permissão/);
      const acesso = async (nome: string) => (await db.query<{ r: boolean }>("SELECT fn_contrato_arquivo_acesso($1) r", [nome])).rows[0]!.r;
      expect(await acesso(`${emp}/${cli}/legado-1.pdf`)).toBe(false);
      expect(await acesso(`${outra}/${cli}/legado-1.pdf`)).toBe(false); // cliente não é da outra empresa
      expect(await acesso(`${outra}/${cliOutra}/legado-1.pdf`)).toBe(true);
      expect(await acesso("qualquer/coisa")).toBe(false);
    } finally { await logar(emp); }
  });

  it("anexa o PDF por contratação, troca devolvendo o anterior e remove", async () => {
    const anexar = async (chave: string, path: string) =>
      (await db.query<{ r: string | null }>("SELECT fn_contrato_arquivo_salvar($1,$2,$3,'Contrato.pdf',1234,$4) r", [cli, chave, path, emp])).rows[0]!.r;
    expect(await anexar("legado", `${emp}/${cli}/legado-1.pdf`)).toBeNull();
    expect(await anexar(oferta, `${emp}/${cli}/${oferta}-1.pdf`)).toBeNull();
    expect(await anexar("legado", `${emp}/${cli}/legado-2.pdf`)).toBe(`${emp}/${cli}/legado-1.pdf`);
    const c = await central();
    expect(c.arquivos["legado"]).toMatchObject({ path: `${emp}/${cli}/legado-2.pdf`, nome: "Contrato.pdf" });
    expect(c.arquivos[oferta]!.path).toBe(`${emp}/${cli}/${oferta}-1.pdf`);
    await expect(anexar("legado", `${outra}/${cli}/legado-3.pdf`)).rejects.toThrow(/Arquivo inválido/);
    await expect(anexar("legado", `${emp}/${cli}/sub/legado-3.pdf`)).rejects.toThrow(/Arquivo inválido/);
    await expect(anexar("legado", `${emp}/${cli}/legado-3.exe`)).rejects.toThrow(/Arquivo inválido/);
    await expect(anexar(id(77), `${emp}/${cli}/x-1.pdf`)).rejects.toThrow(/Contratação não encontrada/);
    const removido = (await db.query<{ r: string | null }>("SELECT fn_contrato_arquivo_remover($1,'legado',$2) r", [cli, emp])).rows[0]!.r;
    expect(removido).toBe(`${emp}/${cli}/legado-2.pdf`);
    expect((await central()).arquivos["legado"]).toBeUndefined();
  });

  it("não deixa anexar PDF a contrato anterior que ainda não foi salvo", async () => {
    await db.exec(`INSERT INTO parceiros VALUES ('${id(5)}','${emp}')`);
    await expect(db.query("SELECT fn_contrato_arquivo_salvar($1,'legado',$2,'c.pdf',10,$3)", [id(5), `${emp}/${id(5)}/legado-1.pdf`, emp])).rejects.toThrow(/Salve o contrato/);
  });
  it("não usa o número de uma Oferta e preserva as condições antigas gravadas para ela", async () => {
    await expect(salvar([{ item_id: id(11), valor: 5 }], { numero: "2026-0021", inicio: "2023-01-01" })).rejects.toThrow(/já é de uma Oferta/);
    // Fluxo antigo: condições da Oferta guardadas no cadastro único do cliente, com o número dela.
    await db.exec(`DELETE FROM clientes_contratos_itens; DELETE FROM clientes_contratos;
      INSERT INTO clientes_contratos(empresa_id,cliente_id,numero,inicio,vigencia_meses,taxa_ativacao,aviso_dias,mensalidade) VALUES ('${emp}','${cli}','#2026-0021','2026-11-05',24,3000,90,2497)`);
    const doSistema = async () => (await contratacoes()).find((c) => c.oferta_id === oferta)!;
    expect(await doSistema()).toMatchObject({ vigencia_meses: 24, taxa_ativacao: 3000, aviso_dias: 90 });
    await salvar([{ item_id: id(12), valor: 700 }], { numero: "CT-2019", inicio: "2019-06-01", aviso_dias: 30 });
    expect(await doSistema()).toMatchObject({ vigencia_meses: 24, taxa_ativacao: 3000, aviso_dias: 90, mensalidade: 2497 });
    expect((await contratacoes()).find((c) => !c.oferta_id)).toMatchObject({ numero: "CT-2019", inicio: "2019-06-01", mensalidade: 700, aviso_dias: 30 });
  });
});
