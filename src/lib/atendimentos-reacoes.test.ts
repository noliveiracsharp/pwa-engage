import { describe, expect, it } from "vitest";
import { aplicarReacao } from "./atendimentos-envio";

describe("aplicarReacao", () => {
  it("troca a reação anterior do mesmo autor (uma por pessoa, como no WhatsApp)", () => {
    const l = aplicarReacao([{ emoji: "👍", origem: "equipe", autor: "u1" }], { emoji: "❤️", origem: "equipe", autor: "u1" });
    expect(l.map((r) => r.emoji)).toEqual(["❤️"]);
  });
  it("mantém a reação do cliente ao lado da do atendente", () => {
    const l = aplicarReacao([{ emoji: "😂", origem: "cliente" }], { emoji: "👍", origem: "equipe", autor: "u1" });
    expect(l.map((r) => r.emoji)).toEqual(["😂", "👍"]);
  });
  it("emoji vazio remove a reação", () => {
    expect(aplicarReacao([{ emoji: "👍", origem: "equipe", autor: "u1" }], { emoji: "", origem: "equipe", autor: "u1" })).toEqual([]);
  });
});
