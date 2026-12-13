import { describe, expect, it } from "vitest";
import { itensReembolso, totalReembolso, valorAReembolsar, parcelasReembolso, resumoDespesas, usoCartaoMes } from "./reembolsos";
const itens = [{ categoria: "pedagio", valor: 46.5, modalidade: "reembolso" }, { categoria: "km", valor: 493.2, modalidade: "reembolso" }];
describe("prestação de contas única", () => {
  it("soma pedágio e km em um reembolso de 539,70 e uma conta em 1x", () => {
    expect(totalReembolso(itens)).toBe(539.7);
    expect(parcelasReembolso(valorAReembolsar({ itens }), 1, "2027-01-15")).toEqual([{ n: 1, total: 1, vencimento: "2027-01-15", valor: 539.7 }]);
  });
  it("preserva todos os itens e comprovantes", () => {
    const linhas = itens.map((i, n) => ({ ...i, comprovante: `anexo${n}` }));
    expect(itensReembolso({ itens: linhas })).toEqual(linhas);
  });
  it("não reembolsa gastos corporativos e mantém uso do cartão", () => {
    const registro = { itens: [...itens, { valor: 70, modalidade: "cartao", cartao_id: "c", data: "2026-12-10" }], status: "pendente", modalidade: "reembolso", valor: 609.7 };
    expect(valorAReembolsar(registro)).toBe(539.7);
    expect(resumoDespesas([registro]).reembolsar).toBe(539.7);
    expect(usoCartaoMes([registro], "c", "2026-12")).toBe(70);
    expect(usoCartaoMes([{ ...registro, status: "reprovado" }], "c", "2026-12")).toBe(0);
  });
  it("mantém despesas antigas e parcelamento consolidado", () => {
    expect(valorAReembolsar({ modalidade: "reembolso", valor: 50 })).toBe(50);
    expect(valorAReembolsar({ modalidade: "cartao", valor: 50 })).toBe(0);
    expect(parcelasReembolso(valorAReembolsar({ itens }), 2, "2027-01-15").map((p) => p.valor)).toEqual([269.85,269.85]);
  });
});
