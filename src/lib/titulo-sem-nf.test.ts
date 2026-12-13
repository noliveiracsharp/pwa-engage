import { describe, expect, it } from "vitest";
import { elegiveisNota, parcelasPontuaisOferta } from "./titulo-fiscal";

describe("títulos elegíveis para nota fiscal em lote", () => {
  it("pula títulos marcados como Não emitir nota fiscal", () => {
    const r = elegiveisNota([{ id: "a", nao_emitir_nf: true }, { id: "b" }]);
    expect(r.elegiveis.map((t) => t["id"])).toEqual(["b"]);
    expect(r.semNf).toBe(1);
  });
  it("pula títulos com nota do sistema antigo já registrada", () => {
    const r = elegiveisNota([{ id: "a", nfe_numero: "1042" }, { id: "b", nfse_numero: "389" }, { id: "c" }]);
    expect(r.elegiveis.map((t) => t["id"])).toEqual(["c"]);
    expect(r.jaEmitidas).toBe(2);
  });
});

describe("parcelas pontuais após nota integral pela Oferta", () => {
  it("marca implantação e produtos, mas preserva mensalidades", () => {
    const ids = parcelasPontuaisOferta([
      { id: "i1", tipo: "receber", categoria: "Implantação / Venda" },
      { id: "i2", tipo: "receber", categoria: "Venda de produtos" },
      { id: "m1", tipo: "receber", categoria: "Mensalidade de contrato" },
      { id: "x", tipo: "receber", categoria: "Implantação / Venda", status: "cancelado" },
    ]);
    expect(ids).toEqual(["i1", "i2"]);
  });
});

import { planoFiscalParcelas } from "./titulo-fiscal";
describe("planoFiscalParcelas", () => {
  it("valor integral em todas as parcelas e trava a partir da 2ª", () => {
    const tits = [
      { id: "p2", tipo: "receber", status: "aberto", categoria: "Implantação / Venda", vencimento: "2027-01-21", origem_id: "o", parceiro_id: "c" },
      { id: "p1", tipo: "receber", status: "aberto", categoria: "Implantação / Venda", vencimento: "2026-12-21", origem_id: "o", parceiro_id: "c" },
      { id: "m", tipo: "receber", status: "aberto", categoria: "Mensalidade de contrato", vencimento: "2026-12-10", origem_id: "o", parceiro_id: "c" },
    ];
    const r = planoFiscalParcelas(tits, [{ tipo: "nfe", valor: 463.44, parceiro_id: "c", orcamento_id: "o" }, { tipo: "nfse", valor: 1290.32, parceiro_id: "c", orcamento_id: "o" }]);
    expect(r).toEqual([
      { id: "p1", campos: { nfe_valor: 463.44, nfse_valor: 1290.32, nao_emitir_nf: false } },
      { id: "p2", campos: { nfe_valor: 463.44, nfse_valor: 1290.32, nao_emitir_nf: true } },
    ]);
  });
});
