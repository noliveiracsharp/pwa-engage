import { describe, expect, it } from "vitest";
import { arredondarPrecoItem, vendaDoItem } from "./itens-precos";

describe("Precisão dos preços do catálogo", () => {
  it("preserva custo de 0,162 e quatro casas no preço manual", () => {
    expect(arredondarPrecoItem(0.162)).toBe(0.162);
    expect(arredondarPrecoItem(0.1625)).toBe(0.1625);
  });
  it("calcula venda com custo 0,162, margem 30% e imposto 13% sem cortar os milésimos", () => {
    expect(vendaDoItem(0.162, 30, 13)).toBe(0.2842);
  });
  it("arredonda apenas a quinta casa no recálculo do catálogo", () => {
    expect(vendaDoItem(0.1625, 30, 13)).toBe(0.2851);
  });
  it("preserva bloqueio de divisor inválido e custo ausente", () => {
    expect(vendaDoItem(0.162, 90, 13)).toBeNull();
    expect(vendaDoItem(0, 30, 13)).toBeNull();
  });
});