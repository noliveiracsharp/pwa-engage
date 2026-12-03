import { describe, expect, it } from "vitest";
import { chavesImportacao, chaveParcela, ehCreditoFatura, totalLiquidoFatura, type ItemFaturaLido } from "./fatura-importacao";

const it_ = (p: Partial<ItemFaturaLido>): ItemFaturaLido => ({ final4: "8346", data: "2026-09-09", descricao: "A S COM SEGURANCA (Parcela 03 de 10)", valor: 894.14, parcela: 3, de: 10, credito: false, ...p });

describe("chave de importação de cartão", () => {
  it("a mesma compra parcelada gera a mesma chave em faturas de meses diferentes", () => {
    const nov = chavesImportacao("g", [it_({ parcela: 3 })])[0]!;
    const dez = chavesImportacao("g", [it_({ parcela: 4, descricao: "A S COM SEGURANCA (Parcela 04 de 10)" })])[0]!;
    expect(nov).toBe(dez);
    expect(chaveParcela(nov, 4)).toBe(chaveParcela(dez, 4));
  });
  it("linhas idênticas na mesma fatura não colidem", () => {
    const c = { descricao: "CRED COMPRA INTERNAC", valor: 560.08, parcela: null, de: null, credito: true };
    const [a, b] = chavesImportacao("g", [it_(c), it_(c)]);
    expect(a).not.toBe(b);
  });
  it("pagamento da fatura anterior não é crédito; estornos são", () => {
    expect(ehCreditoFatura(it_({ descricao: "PAGAMENTO ON LINE", credito: true, valor: 9545.47 }))).toBe(false);
    expect(ehCreditoFatura(it_({ descricao: "CRED COMPRA NACIONAL", credito: true, valor: 49 }))).toBe(true);
  });
  it("total líquido = despesas − créditos (fatura Inter nov/26: 14.356,48 − 3.499,41)", () => {
    const itens = [it_({ valor: 14356.48 }), it_({ descricao: "CRED COMPRA INTERNAC", credito: true, valor: 3499.41 }), it_({ descricao: "PAGAMENTO ON LINE", credito: true, valor: 9545.47 })];
    expect(totalLiquidoFatura(itens)).toBe(10857.07);
  });
});
