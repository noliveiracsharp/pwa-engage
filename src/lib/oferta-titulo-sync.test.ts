import { describe, expect, it } from "vitest";
import { divergenciaImplantacao, valorEsperadoDoTitulo } from "./oferta-titulo-sync";
import { titulosDaOferta } from "./financeiro";

describe("vínculo Oferta ↔ Contas a Receber", () => {
  it("contrato manual de R$ 5.000 vinculado a Oferta com 3 mensais soma 5.000", () => {
    const oferta = { total_recorrente: 5000, total_liquido: 0 };
    expect(valorEsperadoDoTitulo({ origem_tipo: "manual", valor: 5000 }, oferta)).toBe(5000);
    expect(valorEsperadoDoTitulo({ origem_tipo: "manual", valor: 5000 }, { total_recorrente: 5200 })).toBe(5200);
  });
  it("parcela de implantação gerada pela Oferta não é sincronizada", () => {
    expect(valorEsperadoDoTitulo({ origem_tipo: "oferta", descricao: "Oferta #1 — Implantação 1/2" }, { total_recorrente: 5000 })).toBeNull();
  });
  it("ativação separa implantação e mensalidades", () => {
    const t = titulosDaOferta({
      id: "o", numero: "#1", total_recorrente: 5000, vigencia_meses: 12,
      parcelas: [{ numero: 1, vencimento: "2026-11-10", valor: 8000 }],
    });
    const imp = t.filter((x) => x.categoria === "Implantação / Venda");
    const men = t.filter((x) => x.categoria === "Mensalidade de contrato");
    expect(imp.map((x) => x.valor)).toEqual([8000]);
    expect(men).toHaveLength(12);
    expect(men[0]).toMatchObject({ vencimento: "2026-12-10", valor: 5000 });
  });
  it("parcelas de implantação abaixo da Oferta são apontadas (caso #2026-0007)", () => {
    const oferta = { id: "o", total_liquido: 71190.97 };
    const parcelas = Array.from({ length: 10 }, (_, i) => ({
      id: `p${i}`, tipo: "receber", origem_tipo: "oferta", origem_id: "o", categoria: "Implantação / Venda",
      descricao: `Oferta #2026-0007 — Implantação ${i + 1}/10`, valor: 6177.25, status: i === 0 ? "pago" : "aberto",
    }));
    expect(divergenciaImplantacao(parcelas, oferta)).toEqual({ esperado: 71190.97, lancado: 61772.5, diferenca: 9418.47, parcelas: 10, emAberto: 9 });
  });
  it("parcelas que somam a Oferta (com centavos de arredondamento) não geram aviso", () => {
    const t = (valor: number, extra = {}) => ({ tipo: "receber", origem_tipo: "oferta", origem_id: "o", categoria: "Implantação / Venda", valor, status: "aberto", ...extra });
    expect(divergenciaImplantacao([t(333.33), t(333.33), t(333.33)], { id: "o", total_liquido: 1000 })).toBeNull();
    // Mensalidades, canceladas e parcelas de outra Oferta ficam fora da soma.
    expect(divergenciaImplantacao([t(1000), t(500, { categoria: "Mensalidade de contrato" }), t(700, { status: "cancelado" }), t(900, { origem_id: "x" })], { id: "o", total_liquido: 1000 })).toBeNull();
  });
  it("sem parcelas, sem total ou com serviços de cronograma próprio não há comparação", () => {
    const t = { tipo: "receber", origem_tipo: "oferta", origem_id: "o", categoria: "Implantação / Venda", valor: 10, status: "aberto" };
    expect(divergenciaImplantacao([], { id: "o", total_liquido: 100 })).toBeNull();
    expect(divergenciaImplantacao([t], { id: "o", total_liquido: 0 })).toBeNull();
    expect(divergenciaImplantacao([t], { id: "o", total_liquido: 100, parcelas_servicos: [{ valor: 90 }] })).toBeNull();
  });
});
