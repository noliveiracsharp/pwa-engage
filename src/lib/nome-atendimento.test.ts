import { describe, expect, it } from "vitest";
import { apelidoAtendimento, nomeParaEquipe, nomeParaCliente, normalizarNomeAtendimento, temNomeAtendimento } from "./nome-atendimento";

describe("nome no atendimento", () => {
  it("equipe vê nome real e apelido diferentes", () => {
    expect(nomeParaEquipe({ nome_atendimento: "José Linhares" }, "Nilton Carlos de Oliveira")).toBe("Nilton Carlos de Oliveira (José Linhares)");
  });
  it("equipe não repete apelidos iguais e mantém real sem apelido", () => {
    expect(nomeParaEquipe({ nome_atendimento: "nilton" }, "Nilton")).toBe("Nilton");
    expect(nomeParaEquipe({}, "Nilton")).toBe("Nilton");
  });
  it("usa o nome de atendimento quando preenchido", () => {
    expect(nomeParaCliente({ nome: "Nilton Souza", nome_atendimento: "Suporte" }, "Nilton")).toBe("Suporte");
  });
  it("em branco, nulo ou só espaços usa o nome real", () => {
    expect(nomeParaCliente({ nome_atendimento: "" }, "Nilton")).toBe("Nilton");
    expect(nomeParaCliente({ nome_atendimento: null }, "Nilton")).toBe("Nilton");
    expect(nomeParaCliente({ nome_atendimento: "   " }, "Nilton")).toBe("Nilton");
  });
  it("sem a coluna no banco (script não executado) mantém o nome real", () => {
    expect(nomeParaCliente({ nome: "Nilton" }, "Nilton")).toBe("Nilton");
    expect(nomeParaCliente(undefined, "Nilton")).toBe("Nilton");
    expect(temNomeAtendimento({ nome: "Nilton" })).toBe(false);
    expect(temNomeAtendimento({ nome_atendimento: null })).toBe(true);
  });
  it("remove marcação do WhatsApp e quebras de linha, que quebrariam o negrito da assinatura", () => {
    expect(normalizarNomeAtendimento("  *Equipe*\n_Suporte_  ")).toBe("Equipe Suporte");
    expect(apelidoAtendimento({ nome_atendimento: "~Ana~ `B`" })).toBe("Ana B");
  });
  it("limita a 40 caracteres", () => {
    expect(normalizarNomeAtendimento("a".repeat(60))).toHaveLength(40);
  });
});
