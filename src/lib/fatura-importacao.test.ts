import { describe, expect, it } from "vitest";
import { chaveItem, descricaoCartao, ehDespesa, lancamentosDaLinha, limparDescricao, parcelasDaLinha, parcelasJaPassadas, parcelasNaoLancadas, posicaoNaSerie } from "./fatura-importacao";

const base = { final4: "8385", data: "2025-11-06", credito: false };

describe("importação de fatura em PDF", () => {
  it("12 de 12 cai na fatura importada e as 11 anteriores voltam no tempo", () => {
    const p = parcelasDaLinha({ ...base, descricao: "MERCADOLIVRE (Parcela 12 de 12)", valor: 114.47, parcela: 12, de: 12 }, "2026-10-25", true);
    expect(p.length).toBe(12);
    expect(p[11]).toMatchObject({ n: 12, vencimento: "2026-10-25", valor: 114.47, anterior: false });
    expect(p[0]).toMatchObject({ n: 1, vencimento: "2025-11-25", anterior: true });
  });
  it("2 de 10 lança a 2ª nesta fatura e a 10ª em junho", () => {
    const p = parcelasDaLinha({ ...base, descricao: "A S COM", valor: 894.14, parcela: 2, de: 10 }, "2026-10-25", false);
    expect(p.map((x) => x.n)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(p[0]!.vencimento).toBe("2026-10-25");
    expect(p[8]!.vencimento).toBe("2027-06-25");
  });
  it("compra à vista vira uma única conta na fatura", () => {
    expect(parcelasDaLinha({ ...base, descricao: "SUPERFRETE", valor: 13.73, parcela: null, de: null }, "2026-10-25", true))
      .toEqual([{ n: 1, total: 1, vencimento: "2026-10-25", valor: 13.73, anterior: false }]);
  });
  it("pagamento da fatura anterior não é lançado", () => {
    expect(ehDespesa({ ...base, descricao: "PAGAMENTO ON LINE", valor: 16460.24, parcela: null, de: null, credito: true })).toBe(false);
    expect(ehDespesa({ ...base, descricao: "PAGAMENTO ON LINE", valor: 16460.24, parcela: null, de: null })).toBe(false);
  });
  it("limpa o texto da parcela", () => {
    expect(limparDescricao("FACE SEG ITAQUAQUECET (Parcela 07 de 10)")).toBe("FACE SEG ITAQUAQUECET");
  });
});

describe("fatura do cartão: conferência e aprovação", () => {
  const compra = { ...base, descricao: "SILVA MATERIAIS (Parcela 03 de 06)", valor: 500, parcela: 3, de: 6 };

  it("toda compra do cartão começa por [CC], uma única vez", () => {
    expect(descricaoCartao("SILVA MATERIAIS (Parcela 03 de 06)")).toBe("[CC] SILVA MATERIAIS");
    expect(descricaoCartao("[CC] Pintura da obra")).toBe("[CC] Pintura da obra");
    expect(descricaoCartao("[cc] loja")).toBe("[CC] loja");
  });
  it("sem lançar meses anteriores: cria só a parcela desta fatura e as futuras, todas em aberto", () => {
    const l = lancamentosDaLinha(compra, "", "2026-12-25", false);
    expect(l.map((x) => x.parcela_n)).toEqual([3, 4, 5, 6]);
    expect(l.every((x) => !x.pago)).toBe(true);
    expect(l[0]).toMatchObject({ descricao: "[CC] SILVA MATERIAIS (3/6)", vencimento: "2026-12-25", valor: 500 });
    expect(l[3]!.vencimento).toBe("2027-03-25");
  });
  it("lançando meses anteriores: as parcelas passadas entram como pagas", () => {
    const l = lancamentosDaLinha(compra, "", "2026-12-25", true);
    expect(l.map((x) => [x.parcela_n, x.pago, x.vencimento])).toEqual([
      [1, true, "2026-10-25"], [2, true, "2026-11-25"], [3, false, "2026-12-25"],
      [4, false, "2027-01-25"], [5, false, "2027-02-25"], [6, false, "2027-03-25"]]);
  });
  it("a descrição ajustada na conferência é a que vai para o lançamento", () => {
    expect(lancamentosDaLinha(compra, "Pintura Projeto Alfa", "2026-12-25", false)[0]!.descricao).toBe("[CC] Pintura Projeto Alfa (3/6)");
  });
  it("crédito abate a fatura com valor negativo", () => {
    const c = { ...base, descricao: "ESTORNO LOJA", valor: 80, parcela: null, de: null, credito: true };
    expect(lancamentosDaLinha(c, "", "2026-12-25", true)).toEqual([
      { parcela_n: 1, total: 1, descricao: "[CC] Crédito: ESTORNO LOJA", vencimento: "2026-12-25", valor: -80, pago: false, credito: true }]);
  });
  it("conta as parcelas que já passaram", () => {
    expect(parcelasJaPassadas(compra)).toBe(2);
    expect(parcelasJaPassadas({ ...compra, parcela: null, de: null })).toBe(0);
  });
  it("compra já lançada é reconhecida com ou sem [CC]", () => {
    expect(chaveItem("[CC] Silva Materiais", 500, 3)).toBe(chaveItem("SILVA MATERIAIS (Parcela 03 de 06)", 500, 3));
  });
  it("série mostra as parcelas anteriores como pagas sem lançá-las", () => {
    const serie = [4, 3, 5, 6].map((n) => ({ descricao: `[CC] SILVA (${n}/6)`, vencimento: `202${n < 4 ? 6 : 7}-${n === 3 ? "12" : `0${n - 3}`}-25`, valor: 500, cartao_id: "c1" }));
    expect(parcelasNaoLancadas(serie)).toEqual([
      { n: 1, total: 6, vencimento: "2026-10-25", valor: 500 }, { n: 2, total: 6, vencimento: "2026-11-25", valor: 500 }]);
    expect(posicaoNaSerie(serie[1]!.descricao, 0, 4)).toEqual({ n: 3, total: 6 });
  });
  it("recorrência e série completa não ganham parcelas fantasmas", () => {
    expect(parcelasNaoLancadas([{ descricao: "Aluguel", vencimento: "2026-12-10", valor: 900, cartao_id: null }])).toEqual([]);
    expect(parcelasNaoLancadas([{ descricao: "X (3/6)", vencimento: "2026-12-10", valor: 900, cartao_id: null }])).toEqual([]);
    expect(parcelasNaoLancadas([{ descricao: "[CC] X (1/6)", vencimento: "2026-12-10", valor: 900, cartao_id: "c" }])).toEqual([]);
    expect(posicaoNaSerie("Aluguel", 1, 12)).toEqual({ n: 2, total: 12 });
  });
});
