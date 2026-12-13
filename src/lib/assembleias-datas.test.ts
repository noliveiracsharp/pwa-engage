import { describe, it, expect } from "vitest";
import { validarDataAssembleia, validarAntecedencia } from "./assembleias";
const agora = new Date(2026, 10, 25, 12);
describe("Datas e prazo da assembleia", () => {
  it.each(["1800-08-09", "9999-01-01", "2026-02-30", "09/08/1800"])("rejeita data inválida %s", (d) => expect(validarDataAssembleia(d, agora)).toBe(false));
  it.each(["2025-01-01", "2026-12-13", "2031-12-31", ""])("permite agendamento no intervalo %s", (d) => expect(validarDataAssembleia(d, agora)).toBe(true));
  it("explica 1 dia existente e 6 dias faltantes para prazo de 7", () => {
    const r = validarAntecedencia({ dataHora: new Date(2026, 10, 26).toISOString(), tipo: "AGE", minAge: 7, minAgo: 8, emergencial: false, agora });
    expect(r.ok).toBe(false); if (!r.ok) { expect(r.motivo).toContain("possui 1 dia(s)"); expect(r.motivo).toContain("faltam 6 dia(s)"); }
  });
  it("não aceita data indefinida como prazo cumprido", () => expect(validarAntecedencia({ dataHora: "invalid", tipo: "AGE", minAge: 7, minAgo: 8, emergencial: false, agora }).ok).toBe(false));
});
