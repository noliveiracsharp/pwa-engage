import { describe, expect, it } from "vitest";
import { kmPercorrido, valorDeslocamento } from "./reembolsos";

describe("quilometragem no reembolso", () => {
  it("km por trecho é final menos inicial", () => expect(kmPercorrido("trecho", 12400, 12550, 0)).toBe(150));
  it("km total usa o valor digitado", () => expect(kmPercorrido("total", 0, 0, 87.5)).toBe(87.5));
  it("km final menor que o inicial não fica negativo", () => expect(kmPercorrido("trecho", 500, 400, 0)).toBe(0));
  it("valor = km × R$/km", () => expect(valorDeslocamento(150, 1.2)).toBe(180));
  it("usa o valor configurado para os 411 km informados", () => expect(valorDeslocamento(kmPercorrido("trecho", 92005, 92416, 0), 1.2)).toBe(493.2));
  it("arredonda em centavos", () => expect(valorDeslocamento(33.3, 1.33)).toBe(44.29));
});
