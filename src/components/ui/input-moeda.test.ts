import { describe, expect, it } from "vitest";
import { formatarMoeda, moedaDeDigitos, precoDeTexto } from "./input-moeda";

describe("InputMoeda", () => {
  it.each(["pt-BR", "en-US", "es-ES"] as const)("mantém o preço de 1000 em BRL no idioma %s", (idioma) => {
    expect(formatarMoeda(1000, idioma)).toBe(
      new Intl.NumberFormat(idioma, { style: "currency", currency: "BRL" }).format(1000),
    );
  });
  it.each(["pt-BR", "en-US", "es-ES"] as const)("preserva os centavos ao editar em %s", (idioma) => {
    expect(moedaDeDigitos(formatarMoeda(12280.7, idioma))).toBe(12280.7);
  });
  it.each(["0,162", "0.162", "0,1625", "0.1625", "15", "0,", ""])("aceita preço unitário %s", (texto) => {
    expect(precoDeTexto(texto)).toBe(texto === "" ? "" : String(Number(texto.replace(",", "."))));
  });
  it.each(["0,16251", "-1", "abc", "1,,2"])("recusa preço inválido %s", (texto) => {
    expect(precoDeTexto(texto)).toBeNull();
  });
  it("preserva preço colado com símbolo e separadores", () => {
    expect(precoDeTexto("R$ 1.234,1625")).toBe("1234.1625");
  });
  it("mostra casas adicionais somente quando necessárias e mantém pagamentos em centavos", () => {
    expect(formatarMoeda(0.162, "pt-BR", 4)).toMatch(/0,162$/);
    expect(formatarMoeda(0.1625, "pt-BR", 4)).toMatch(/0,1625$/);
    expect(formatarMoeda(15, "pt-BR", 4)).toMatch(/15,00$/);
    expect(formatarMoeda(0.1625, "pt-BR")).toMatch(/0,16$/);
  });
});