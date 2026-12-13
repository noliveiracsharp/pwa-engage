import { describe, expect, it } from "vitest";
import { fornecedorPorDocumento, parcelasReembolso } from "./reembolsos";

describe("reembolso parcelado", () => {
  it("divide 410,61 em 3x com centavos na última", () => {
    const p = parcelasReembolso(410.61, 3, "2027-01-15");
    expect(p.map((x) => x.valor)).toEqual([136.87, 136.87, 136.87]);
    expect(p.reduce((s, x) => s + x.valor, 0)).toBeCloseTo(410.61, 2);
    expect(p.map((x) => x.vencimento)).toEqual(["2027-01-15", "2027-02-15", "2027-03-15"]);
  });
  it("sobra de arredondamento vai para a última parcela", () => {
    expect(parcelasReembolso(100, 3, "2027-01-10").map((x) => x.valor)).toEqual([33.33, 33.33, 33.34]);
  });
  it("1x mantém o valor e a data escolhida", () => {
    expect(parcelasReembolso(50, 1, "2027-01-16")).toEqual([{ n: 1, total: 1, vencimento: "2027-01-16", valor: 50 }]);
  });
  it("mês curto usa o último dia útil seguinte", () => {
    expect(parcelasReembolso(90, 2, "2027-01-31")[1]?.vencimento).toBe("2027-03-01");
  });
  it("acha o fornecedor pelo CNPJ lido", () => {
    expect(fornecedorPorDocumento([{ id: "f1", documento: "12.345.678/0001-90" }], "12345678000190")).toBe("f1");
    expect(fornecedorPorDocumento([{ id: "f1", documento: "123" }], "")).toBe("");
  });
});
