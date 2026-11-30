import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { cartaoDaFatura, finalCartaoSchema, painelCartoesSchema, quantidadeLancamentos } from "./cartoes-painel";
import { limiteGrupoCartao } from "./financeiro";

const empresa = "00000000-0000-0000-0000-000000000001";
const outra = "00000000-0000-0000-0000-000000000002";
const titular = "00000000-0000-0000-0000-000000000003";
const cancelado = "00000000-0000-0000-0000-000000000004";
const db = new PGlite();

describe("cartões antigos identificados somente pelo final", () => {
  it("aceita os quatro dígitos sem exigir o número completo", () => {
    expect(finalCartaoSchema.parse("0034")).toBe("0034");
    expect(finalCartaoSchema.safeParse("1234567812340034").success).toBe(false);
    expect(finalCartaoSchema.safeParse("034").success).toBe(false);
  });
  it("encontra cartão inativo pelo final para importar a fatura", () => {
    expect(cartaoDaFatura([{ id: "antigo", final4: "0034", ativo: false }], "0034")?.["id"]).toBe("antigo");
  });
  it("não atribui final desconhecido ou ambíguo a outro cartão", () => {
    expect(cartaoDaFatura([{ id: "a", final4: "0034" }], "9999")).toBeUndefined();
    expect(cartaoDaFatura([{ id: "a", final4: "0034" }, { id: "b", final4: "0034" }], "0034")).toBeUndefined();
  });
});

describe("painel agregado dos cartões no PostgreSQL", () => {
  beforeAll(async () => {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${empresa}'::uuid $$;
      GRANT USAGE ON SCHEMA auth TO authenticated;
      CREATE FUNCTION fin_rpc_empresa(p uuid) RETURNS uuid LANGUAGE sql AS $$ SELECT CASE WHEN p='${empresa}'::uuid THEN p END $$;
      CREATE TABLE despesas_cartoes(id uuid PRIMARY KEY,empresa_id uuid,descricao text,bandeira text,final4 text,
        conta_bancaria_id uuid,limite_total numeric,limite_mensal numeric,cartao_titular_id uuid,
        dia_fechamento integer,dia_vencimento integer,melhor_dia_compra integer,ativo boolean);
      CREATE TABLE financeiro_contas_bancarias(id uuid PRIMARY KEY,empresa_id uuid,descricao text);
      CREATE TABLE financeiro_titulos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),empresa_id uuid,cartao_id uuid,
        vencimento date,status text,valor numeric,descricao text,parcela_n integer);
      ALTER TABLE financeiro_titulos ENABLE ROW LEVEL SECURITY;
      CREATE POLICY oculto ON financeiro_titulos FOR SELECT TO authenticated USING(false);
      INSERT INTO despesas_cartoes(id,empresa_id,descricao,final4,limite_total,cartao_titular_id,ativo) VALUES
        ('${titular}','${empresa}','Titular','8346',54800,null,true),
        ('${cancelado}','${empresa}','Cancelado','0034',0,'${titular}',false);
      INSERT INTO financeiro_titulos(empresa_id,cartao_id,vencimento,status,valor) VALUES
        ('${empresa}','${titular}','2099-11-25','aberto',19998.48),
        ('${empresa}','${cancelado}','2099-11-25','aberto',15589.65),
        ('${empresa}','${cancelado}','2099-11-25','pago',100),
        ('${empresa}','${cancelado}','2099-11-25','cancelado',5000),
        ('${outra}','${titular}','2099-11-25','aberto',99999);
      INSERT INTO financeiro_titulos(empresa_id,cartao_id,vencimento,status,valor)
        SELECT '${empresa}','${titular}','2099-12-25','pago',1 FROM generate_series(1,1200);
    `);
    const sql = await readFile(new URL("../../supabase/sql/conectcon-cartoes-painel.sql", import.meta.url), "utf8");
    await db.exec(sql);
    await db.exec(sql);
    await db.exec("SET ROLE authenticated");
  }, 30_000);
  afterAll(async () => { await db.close(); });
  async function painel() {
    const res = await db.query<{ painel: unknown }>("SELECT fn_financeiro_cartoes_painel($1) AS painel", [empresa]);
    return painelCartoesSchema.parse(res.rows[0]?.painel);
  }
  it("preserva limite único com parcelas de cartão cancelado e não inclui outra empresa", async () => {
    const p = await painel();
    expect(p.cartoes.find(c => c["id"] === cancelado)?.["ativo"]).toBe(false);
    expect(limiteGrupoCartao(p.cartoes, p.titulos, titular).disponivel).toBe(19211.87);
    expect(limiteGrupoCartao(p.cartoes, p.titulos, cancelado).usadoGrupo).toBe(35588.13);
    expect(limiteGrupoCartao(p.cartoes, p.titulos, cancelado).usadoProprio).toBe(15589.65);
  });
  it("agrega mais de mil lançamentos sem truncar valor nem quantidade", async () => {
    const p = await painel();
    const dezembro = p.titulos.filter(t => String(t["vencimento"]).startsWith("2099-12"));
    expect(dezembro).toHaveLength(1);
    expect(dezembro.reduce((s,t) => s + quantidadeLancamentos(t), 0)).toBe(1200);
    expect(Number(dezembro[0]?.["valor"])).toBe(1200);
    expect(p.titulos).toHaveLength(4);
  });
  it("recusa empresa não autorizada em vez de informar saldo zero", async () => {
    await expect(db.query("SELECT fn_financeiro_cartoes_painel($1)", [outra])).rejects.toThrow("Empresa não autorizada");
    await expect(db.query("SELECT fn_financeiro_cartao_fatura_existentes($1,$2)", [outra,"2099-11-25"])).rejects.toThrow("Empresa não autorizada");
  });
  it("verifica fatura de cartão inativo sem trazer lançamentos de outra empresa", async () => {
    const r = await db.query<{ cartao_id: string; valor: string }>("SELECT cartao_id, valor FROM fn_financeiro_cartao_fatura_existentes($1,$2)", [empresa,"2099-11-25"]);
    expect(r.rows.filter(t => t.cartao_id === cancelado)).toHaveLength(3);
    expect(r.rows.some(t => Number(t.valor) === 99999)).toBe(false);
  });
  it("visitante não pode consultar o painel", async () => {
    await db.exec("RESET ROLE; SET ROLE anon");
    try { await expect(db.query("SELECT fn_financeiro_cartoes_painel($1)", [empresa])).rejects.toThrow("permission denied"); }
    finally { await db.exec("RESET ROLE; SET ROLE authenticated"); }
  });
  it("banco aceita somente quatro dígitos novos sem alterar vínculo compartilhado", async () => {
    await db.exec("RESET ROLE");
    try {
      await db.query("UPDATE despesas_cartoes SET final4=$1 WHERE id=$2", ["0034", cancelado]);
      await expect(db.query("UPDATE despesas_cartoes SET final4=$1 WHERE id=$2", ["1234567812340034",cancelado])).rejects.toThrow("cartao_final4_valido");
      const r = await db.query<{ titular: string }>("SELECT cartao_titular_id AS titular FROM despesas_cartoes WHERE id=$1", [cancelado]);
      expect(r.rows[0]?.titular).toBe(titular);
    } finally { await db.exec("SET ROLE authenticated"); }
  });
});