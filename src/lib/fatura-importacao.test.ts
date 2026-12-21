import { describe, expect, it } from "vitest";
import { chaveItem, chaveParcela, chavesImportacao, descricaoCartao, ehDespesa, lancamentosDaLinha, lerTextoFatura, limparDescricao, parcelasDaLinha, parcelasFuturas, parcelasJaPassadas, parcelasNaoLancadas, posicaoNaSerie, totalLiquidoFatura } from "./fatura-importacao";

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

describe("fatura do Inter: internacionais, antecipações e créditos", () => {
  const texto = [
    "Total da sua fatura", "R$ 1.030,00", "Data de Vencimento 25/12/2026",
    "Despesas do mês R$ 1.230,00", "Fatura atual R$ 1.030,00",
    "CARTÃO 5497****4168",
    "25 de nov. 2026 LOJA X (Parcela 01 de 03) - R$ 100,00",
    "25 de nov. 2026 LOJA X (Parcela 02 de 03) - R$ 100,00",
    "25 de nov. 2026 LOJA X (Parcela 03 de 03) - R$ 100,00",
    "04 de dez. 2026 LOJA X (Parcela 01 de 03) - + R$ 200,00",
    "26 de nov. 2026 OPENAI *CHATGPT SUBSCR - R$ 48,25",
    "Valor e símbolo da moeda de origem: 8,00 USD", "Valor em dólar americano: $ 8,00", "Cotação do dólar americano: R$ 6,0313",
    "19 de nov. 2026 OPENAI - + R$ 618,28",
    "Valor e símbolo da moeda de origem: 100,00 USD", "Valor em dólar americano: $ 100,00", "Cotação do dólar americano: R$ 6,1828",
    "27 de out. 2026 REV CR COMPRA INTERNAC - R$ 560,08",
    "28 de nov. 2026 IOF INTERNACIONAL - R$ 1,67",
    "09 de set. 2026 A S COM SEGURANCA (Parcela 04 de 10) -", "R$ 320,00",
    "Total CARTÃO 5497****4168 R$ 1.230,00",
    "A S COM SEGURANCA (Parcela 05 de", "R$ 320,00", "10)",
  ].join("\n");
  const r = lerTextoFatura(texto);
  const de = (d: string) => r.itens.filter((i) => i.descricao.startsWith(d));

  it("fecha no total a pagar: crédito internacional não abatido pelo banco fica fora da conta", () => {
    expect(r.total).toBe(1030);
    expect(totalLiquidoFatura(r.itens)).toBe(1030);
    expect(de("OPENAI").map((i) => [i.credito, i.foraDoTotal ?? false, i.origem])).toEqual([
      [false, false, "8,00 USD • cotação R$ 6,0313"], [true, true, "100,00 USD • cotação R$ 6,1828"]]);
  });
  it("estorno nacional continua abatendo a fatura", () => {
    const c = r.itens.find((i) => i.credito && i.valor === 200)!;
    expect(c.foraDoTotal).toBeUndefined();
    expect(lancamentosDaLinha(c, "", "2026-12-25", false)[0]).toMatchObject({ valor: -200, credito: true });
  });
  it("parcelas antecipadas entram só nesta fatura, sem futuras nem anteriores", () => {
    const x = de("LOJA X").filter((i) => !i.credito);
    expect(x.map((i) => i.antecipada)).toEqual([true, true, true]);
    expect(x.flatMap((i) => lancamentosDaLinha(i, "", "2026-12-25", true)).map((l) => [l.descricao, l.vencimento, l.pago])).toEqual([
      ["[CC] LOJA X (1/3)", "2026-12-25", false], ["[CC] LOJA X (2/3)", "2026-12-25", false], ["[CC] LOJA X (3/3)", "2026-12-25", false]]);
    expect(x.map((i) => parcelasJaPassadas(i) + parcelasFuturas(i))).toEqual([0, 0, 0]);
    expect(new Set(chavesImportacao("g", x).map((k, n) => chaveParcela(k, x[n]!.parcela!))).size).toBe(3);
  });
  it("compra parcelada comum segue projetando as futuras, mesmo com o valor na linha de baixo", () => {
    const a = de("A S COM")[0]!;
    expect(de("A S COM").length).toBe(1);
    expect(a).toMatchObject({ valor: 320, parcela: 4, de: 10 });
    expect(a.antecipada).toBeUndefined();
    expect(parcelasFuturas(a)).toBe(6);
  });
  it("IOF e reversão de crédito são despesas da fatura", () => {
    expect([...de("IOF"), ...de("REV CR")].every((i) => ehDespesa(i))).toBe(true);
  });
  it("sem total no PDF ou com diferença de outra origem, nenhum crédito é retirado", () => {
    expect(lerTextoFatura(texto.replace(/R\$ 1\.030,00/g, "R$ 999,00")).itens.some((i) => i.foraDoTotal)).toBe(false);
  });
});
