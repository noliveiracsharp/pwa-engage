import { describe, expect, it } from "vitest";
import {
  contarNaoLidasAbas,
  escolherAbaInicial,
  formatarBadgeChat,
  ordenarAtendentesChat,
  ordenarGruposChat,
} from "@/lib/chat-interno-badges";

describe("chat-interno-badges", () => {
  const usuarios = [
    { id: "u1", nome: "Carlos" },
    { id: "u2", nome: "Ana" },
    { id: "u3", nome: "Bruno" },
  ];
  const grupos = [
    { id: "g1", nome: "Suporte" },
    { id: "g2", nome: "Comercial" },
  ];

  it("separa contagens por aba e ignora chaves órfãs de outra empresa", () => {
    const res = contarNaoLidasAbas({
      naoLidas: { u1: 2, g2: 1, "outra-empresa-id": 5, u2: 0 },
      usuarios,
      grupos,
      tarefasPendentes: 3,
      condo: false,
    });

    expect(res).toEqual({
      atendentes: 2,
      grupos: 1,
      tarefas: 3,
      totalMensagens: 3,
      total: 6,
    });
  });

  it("zera tarefas no modo condomínio", () => {
    const res = contarNaoLidasAbas({
      naoLidas: { g1: 4 },
      usuarios,
      grupos,
      tarefasPendentes: 2,
      condo: true,
    });

    expect(res.tarefas).toBe(0);
    expect(res.grupos).toBe(4);
    expect(res.total).toBe(4);
  });

  it("direciona para Grupos quando só há mensagens não lidas em grupos", () => {
    expect(
      escolherAbaInicial({ atendentes: 0, grupos: 1, tarefas: 0, condo: false, atual: "atendentes" }),
    ).toBe("grupos");
  });

  it("direciona para Tarefas quando só há tarefas pendentes", () => {
    expect(
      escolherAbaInicial({ atendentes: 0, grupos: 0, tarefas: 2, condo: false, atual: "atendentes" }),
    ).toBe("tarefas");
  });

  it("mantém Atendentes quando há não lidas tanto em Atendentes quanto em Grupos", () => {
    expect(
      escolherAbaInicial({ atendentes: 1, grupos: 3, tarefas: 1, condo: false, atual: "grupos" }),
    ).toBe("atendentes");
  });

  it("nunca deixa na aba tarefas no modo condomínio", () => {
    expect(
      escolherAbaInicial({ atendentes: 0, grupos: 0, tarefas: 5, condo: true, atual: "tarefas" }),
    ).toBe("atendentes");
  });

  it("coloca atendentes com não lidas no topo mesmo offline, depois online e alfabético", () => {
    const ordenados = ordenarAtendentesChat(usuarios, new Set(["u1"]), { u3: 2 });
    expect(ordenados.map((u) => u["id"])).toEqual(["u3", "u1", "u2"]);
  });

  it("coloca grupos com não lidas no topo, depois ordem alfabética", () => {
    const ordenados = ordenarGruposChat(grupos, { g1: 1 });
    expect(ordenados.map((g) => g["id"])).toEqual(["g1", "g2"]);

    const semNaoLidas = ordenarGruposChat(grupos, {});
    expect(semNaoLidas.map((g) => g["id"])).toEqual(["g2", "g1"]);
  });

  it("formata badges respeitando limite", () => {
    expect(formatarBadgeChat(0)).toBe("");
    expect(formatarBadgeChat(1)).toBe("1");
    expect(formatarBadgeChat(10, 9)).toBe("9+");
    expect(formatarBadgeChat(100, 99)).toBe("99+");
  });
});