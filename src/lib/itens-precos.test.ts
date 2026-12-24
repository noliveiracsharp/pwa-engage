import { describe, expect, it } from "vitest";
import { arredondarPrecoItem, custoDoItem, vendaDoItem } from "./itens-precos";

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

describe("Cálculo inverso do custo", () => {
  it("calcula custo com venda 399, margem 47,93 e imposto 13 sem alterar os percentuais", () => {
    expect(custoDoItem(399, 47.93, 13)).toBe(155.8893);
  });
  it("preserva quatro casas decimais", () => {
    expect(custoDoItem(0.2851, 30, 13)).toBe(0.1625);
  });
  it("aceita margem e imposto zero", () => {
    expect(custoDoItem(399, 0, 0)).toBe(399);
  });
  it.each([[399, 87, 13], [399, 90, 13], [0, 30, 13], [-1, 30, 13], [399, -1, 13], [399, 30, -1], [Infinity, 30, 13], [399, NaN, 13]])("recusa valores inválidos (%s, %s, %s)", (venda, margem, imposto) => {
    expect(custoDoItem(venda, margem, imposto)).toBeNull();
  });
});