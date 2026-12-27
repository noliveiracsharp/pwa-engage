import { describe, it, expect } from "vitest";
import { criarControleAvisosFila, estaAguardando } from "./atendimentos-alerta";

describe("estaAguardando", () => {
  it("sem responsável e humano = aguardando", () => expect(estaAguardando({ modo_atendimento: "Humano", status: "Aguardando" })).toBe(true));
  it("com responsável não é fila", () => expect(estaAguardando({ usuario_responsavel_id: "u1", modo_atendimento: "Humano" })).toBe(false));
  it("IA não avisa", () => expect(estaAguardando({ modo_atendimento: "IA" })).toBe(false));
  it("encerramento registrado não volta a parecer fila sem texto de status", () => expect(estaAguardando({ encerrado_em: "2026-12-27T11:00:00Z", modo_atendimento: "Humano" })).toBe(false));
  it("encerrado não avisa", () => expect(estaAguardando({ status: "Encerrado" })).toBe(false));
});

describe("avisos de fila", () => {
  it("não repete na mesma entrada e permite avisar após sair e voltar", () => {
    const c = criarControleAvisosFila();
    expect(c.reservar("1")).toBe(true);
    expect(c.reservar("1")).toBe(false);
    c.saiu("1");
    expect(c.reservar("1")).toBe(true);
  });
  it("novo contexto não herda avisos antigos", () => {
    const c = criarControleAvisosFila();
    c.reservar("1");
    expect(criarControleAvisosFila().reservar("1")).toBe(true);
    expect(c.reservar("")).toBe(false);
  });
});
