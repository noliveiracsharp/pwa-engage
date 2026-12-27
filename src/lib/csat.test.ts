import { describe, expect, it } from "vitest";
import { avaliacoesPendentes, detectarNota, ehRespostaDaPesquisa, notaDaLinha } from "./csat";

describe("detectarNota", () => {
  it("número simples", () => expect(detectarNota("5")).toBe(5));
  it("nota com palavra", () => expect(detectarNota("Nota 4")).toBe(4));
  it("estrelas emoji", () => expect(detectarNota("⭐⭐⭐")).toBe(3));
  it("opção da lista", () => expect(detectarNota("2 ⭐⭐ Regular")).toBe(2));
  it("fora da escala", () => expect(detectarNota("7")).toBeNull());
  it("conversa normal não é nota", () => expect(detectarNota("Oi, preciso de ajuda")).toBeNull());
  it("frase com número não é nota", () => expect(detectarNota("tenho 3 dúvidas")).toBeNull());
});

describe("notaDaLinha", () => {
  it("linha 1 é nota 1", () => expect(notaDaLinha("1")).toBe(1));
  it("linha 5 é nota 5", () => expect(notaDaLinha("5")).toBe(5));
});

describe("ehRespostaDaPesquisa", () => {
  it("toque na lista Avaliar (título com estrelas)", () => expect(ehRespostaDaPesquisa("5", "5 ⭐⭐⭐⭐⭐ Excelente")).toBe(true));
  it("texto digitado com estrelas", () => expect(ehRespostaDaPesquisa("⭐⭐⭐⭐")).toBe(true));
  it("número solto pode ser opção de menu", () => expect(ehRespostaDaPesquisa("1")).toBe(false));
  it("opção de menu do robô sem estrelas", () => expect(ehRespostaDaPesquisa("2", "2. Financeiro")).toBe(false));
});

describe("avaliacoesPendentes", () => {
  const agora = new Date("2026-12-27T12:00:00Z");
  const lista = [
    { id: "a", protocolo: "#1", nota: null, encerrado_em: "2026-12-20T10:00:00Z" },
    { id: "b", protocolo: "#2", nota: 5, encerrado_em: "2026-12-26T10:00:00Z" },
    { id: "c", protocolo: "#3", nota: null, encerrado_em: "2026-12-27T09:00:00Z" },
    { id: "d", protocolo: "#4", nota: null, encerrado_em: "2026-10-01T10:00:00Z" },
    { id: "e", protocolo: "#5", nota: 0, encerrado_em: "2026-12-27T10:00:00Z" },
    { id: "f", protocolo: "#6", nota: null, encerrado_em: null },
  ];
  it("só encerrados sem nota nos últimos 30 dias, do mais recente ao mais antigo", () =>
    expect(avaliacoesPendentes(lista, agora).map((a) => a.id)).toEqual(["c", "a"]));
  it("nota 0 já é uma avaliação", () => expect(avaliacoesPendentes(lista, agora).some((a) => a.id === "e")).toBe(false));
});
