import { describe, expect, it } from "vitest";
import { identificarEstornosCasados, lerTextoFatura, totalLiquidoFatura, type ItemFaturaLido } from "./fatura-importacao";

const compra = (parcela: number): ItemFaturaLido => ({ final4: "4168", data: "2026-11-25", descricao: `MERCADOLIVRE (Parcela ${parcela} de 10)`, valor: 430, parcela, de: 10, credito: false, antecipada: true });
const credito: ItemFaturaLido = { ...compra(1), data: "2026-12-04", credito: true, valor: 4300 };
const fatura = () => [...Array.from({ length: 10 }, (_, n) => compra(n + 1)), { ...credito }];

describe("identificação sugerida de estorno integral", () => {
  it("identifica 10 parcelas de 430 e o crédito de 4300 sem alterar as linhas", () => {
    const itens = fatura(), antes = structuredClone(itens);
    expect(identificarEstornosCasados(itens)).toEqual([{ compras: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], credito: 10, loja: "MERCADOLIVRE", valor: 4300 }]);
    expect(itens).toEqual(antes);
    expect(totalLiquidoFatura(itens)).toBe(0);
  });
  it("integra a identificação com o leitor e aceita prefixo explícito de estorno", () => {
    const texto = ["CARTÃO 5497****4168", ...Array.from({ length: 10 }, (_, n) => `25 de nov. 2026 MERCADOLIVRE (Parcela ${n + 1} de 10) - R$ 430,00`), "04 de dez. 2026 ESTORNO MERCADOLIVRE - + R$ 4.300,00"].join("\n");
    expect(identificarEstornosCasados(lerTextoFatura(texto).itens)[0]).toMatchObject({ credito: 10, valor: 4300 });
  });
  it("não casa estorno parcial ou com diferença de um centavo", () => {
    for (const valor of [430, 4299.99, 4300.01]) expect(identificarEstornosCasados([...fatura().slice(0, 10), { ...credito, valor }])).toEqual([]);
  });
  it("exige mesma loja, cartão e crédito posterior à compra", () => {
    for (const mudanca of [{ descricao: "OUTRA LOJA" }, { final4: "8385" }, { data: "2026-11-24" }, { final4: null }, { data: null }]) {
      expect(identificarEstornosCasados([...fatura().slice(0, 10), { ...credito, ...mudanca }])).toEqual([]);
    }
  });
  it("exige todas as parcelas sem repetição nem número fora da série", () => {
    expect(identificarEstornosCasados(fatura().slice(1))).toEqual([]);
    expect(identificarEstornosCasados([compra(1), ...fatura().slice(1, 9), compra(1), credito])).toEqual([]);
    expect(identificarEstornosCasados([compra(11), ...fatura().slice(1)])).toEqual([]);
  });
  it("não usa pagamentos ou créditos fora do total da fatura", () => {
    for (const mudanca of [{ foraDoTotal: true as const }, { descricao: "PAGAMENTO ON LINE" }]) {
      expect(identificarEstornosCasados([...fatura().slice(0, 10), { ...credito, ...mudanca }])).toEqual([]);
    }
  });
  it("não decide entre dois créditos iguais nem reutiliza um crédito em duas compras", () => {
    expect(identificarEstornosCasados([...fatura(), { ...credito }])).toEqual([]);
    expect(identificarEstornosCasados([...fatura(), ...fatura().slice(0, 10).map((i) => ({ ...i, data: "2026-11-26" }))])).toEqual([]);
  });
  it("OPENAI e reversão internacional com valores diferentes não formam par", () => {
    expect(identificarEstornosCasados([{ ...credito, descricao: "OPENAI", valor: 618.28 }, { ...compra(1), descricao: "REV CR COMPRA INTERNAC", valor: 560.08, parcela: null, de: null }])).toEqual([]);
  });
});