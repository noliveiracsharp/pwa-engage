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
    expect(r.map((x) => ({ id: x.id, campos: x.campos }))).toEqual([
      { id: "p1", campos: { nfe_valor: 463.44, nfse_valor: 1290.32, nao_emitir_nf: false } },
      { id: "p2", campos: { nfe_valor: 463.44, nfse_valor: 1290.32, nao_emitir_nf: true } },
    ]);
  });
});

describe("planoFiscalParcelas com pagador divergente", () => {
  it("venda de um único pagador casa pela Oferta mesmo com cadastro diferente", () => {
    const tits = [
      { id: "p1", tipo: "receber", status: "aberto", categoria: "Implantação / Venda", vencimento: "2026-12-21", origem_id: "o", parceiro_id: "c2" },
      { id: "p2", tipo: "receber", status: "aberto", categoria: "Implantação / Venda", vencimento: "2027-01-21", origem_id: "o", parceiro_id: "c2" },
    ];
    const r = planoFiscalParcelas(tits, [{ tipo: "nfe", valor: 463.44, parceiro_id: "c1", orcamento_id: "o" }]);
    expect(r.map((x) => [x.id, x.campos.nfe_valor, x.campos.nao_emitir_nf])).toEqual([["p1", 463.44, false], ["p2", 463.44, true]]);
  });
  it("venda com dois pagadores não mistura notas", () => {
    const tits = [
      { id: "a", tipo: "receber", status: "aberto", categoria: "Implantação / Venda", vencimento: "2026-12-21", origem_id: "o", parceiro_id: "x" },
      { id: "b", tipo: "receber", status: "aberto", categoria: "Implantação / Venda", vencimento: "2026-12-21", origem_id: "o", parceiro_id: "y" },
    ];
    expect(planoFiscalParcelas(tits, [{ tipo: "nfe", valor: 10, parceiro_id: "z", orcamento_id: "o" }])).toEqual([]);
  });
});

import { fiscalDaParcelaVenda, notasVendaAutorizadas } from "./titulo-fiscal";
describe("quadro Documentos fiscais da venda parcelada", () => {
  const parcelas = [
    { id: "p1", tipo: "receber", status: "aberto", categoria: "Implantação / Venda", vencimento: "2026-12-21", origem_id: "o", parceiro_id: "cli2" },
    { id: "p2", tipo: "receber", status: "aberto", categoria: "Implantação / Venda", vencimento: "2027-01-21", origem_id: "o", parceiro_id: "cli2" },
  ];
  const notas = notasVendaAutorizadas([
    { orcamento_id: "o", tipo: "nfe", status: "autorizada", numero: "5", serie: "1", valor: 463.44, parceiro_id: "cli1" },
    { orcamento_id: "o", tipo: "nfse", status: "autorizada", numero: "595", valor: 1290.32, parceiro_id: "cli1" },
    { orcamento_id: "o", tipo: "nfse", status: "rascunho", valor: 645.16, parceiro_id: "cli1" },
    { orcamento_id: "o", tipo: "nfse", status: "autorizada", numero: "700", valor: 300, parceiro_id: "cli1", competencia: "2026-12-01" },
  ], "o");
  it("1ª parcela: números e valores integrais, com nota", () => {
    expect(fiscalDaParcelaVenda("p1", parcelas, notas)).toEqual({ nfe_numero: "5", nfe_serie: "1", nfse_numero: "595", nfe_valor: 463.44, nfse_valor: 1290.32, nao_emitir_nf: false });
  });
  it("2ª parcela: mesmos números e valores, marcada Não emitir nota fiscal", () => {
    expect(fiscalDaParcelaVenda("p2", parcelas, notas)).toEqual({ nfe_numero: "5", nfe_serie: "1", nfse_numero: "595", nfe_valor: 463.44, nfse_valor: 1290.32, nao_emitir_nf: true });
  });
  it("sem nota autorizada não altera o quadro", () => {
    expect(fiscalDaParcelaVenda("p1", parcelas, [])).toBeNull();
  });
});
