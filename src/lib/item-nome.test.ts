import { describe, expect, it } from "vitest";
import { nomeItemCompleto, descricaoItemCompleta } from "./item-nome";

describe("nome completo do item", () => {
  it("junta descrição, marca e modelo", () => {
    expect(nomeItemCompleto({ descricao: "Câmera Bullet", modelo: "VHD 1120" }, "Intelbras")).toBe("Câmera Bullet Intelbras VHD 1120");
  });
  it("ignora partes vazias", () => {
    expect(nomeItemCompleto({ descricao: "Cabo UTP", modelo: "" }, null)).toBe("Cabo UTP");
  });
});

describe("descrição completa com detalhe", () => {
  it("preserva descrição, marca, modelo e detalhe", () => {
    expect(descricaoItemCompleta({ descricao: "Catraca", modelo: "Mini Torniquete PT ALZ" }, "Alianza", "Instalar na portaria"))
      .toBe("Catraca Alianza Mini Torniquete PT ALZ — Instalar na portaria");
  });
  it("não repete o nome nem a descrição curta vindos do rateio", () => {
    const i = { descricao: "Catraca", modelo: "PT ALZ" };
    expect(descricaoItemCompleta(i, "Alianza", "Catraca")).toBe("Catraca Alianza PT ALZ");
    expect(descricaoItemCompleta(i, "Alianza", "Catraca Alianza PT ALZ")).toBe("Catraca Alianza PT ALZ");
  });
  it("mantém detalhe sem catálogo e não inventa marca/modelo", () => {
    expect(descricaoItemCompleta(null, null, "Serviço manual")).toBe("Serviço manual");
    expect(descricaoItemCompleta({ descricao: "Cabo" }, null, "Azul")).toBe("Cabo — Azul");
  });
});
