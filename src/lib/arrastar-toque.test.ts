import { describe, expect, it } from "vitest";
import { passouDaFolga, velocidadeBorda } from "./arrastar-toque";

describe("arrastar por toque", () => {
  it("só rola quando o dedo chega perto da borda, e mais rápido quanto mais perto", () => {
    expect(velocidadeBorda(200, 400)).toBe(0);
    expect(velocidadeBorda(10, 400)).toBeLessThan(velocidadeBorda(50, 400));
    expect(velocidadeBorda(50, 400)).toBeLessThan(0);
    expect(velocidadeBorda(390, 400)).toBeGreaterThan(velocidadeBorda(350, 400));
    expect(velocidadeBorda(350, 400)).toBeGreaterThan(0);
  });
  it("não rola em área sem tamanho e mantém uma faixa central em telas estreitas", () => {
    expect(velocidadeBorda(5, 0)).toBe(0);
    expect(velocidadeBorda(60, 120)).toBe(0);
  });
  it("trata como rolagem da tela o toque que anda antes do tempo de segurar", () => {
    expect(passouDaFolga(3, 4)).toBe(false);
    expect(passouDaFolga(0, 11)).toBe(true);
    expect(passouDaFolga(8, 8)).toBe(true);
  });
});
