import { describe, expect, it } from "vitest";
import { deveGravarTecnico, ehDaPrestadora, executorDaOrdem, juntarOrdens, registroDaOrdem, semColuna, sugestoesTecnico, tecnicoDaOrdem } from "./manutencoes-autoria";

const nome = (id: string) => (id === "u1" ? "Leonardo Andrade" : undefined);

describe("técnico apontado é separado de quem registrou", () => {
  it("mostra o técnico apontado, nunca quem registrou", () => {
    expect(tecnicoDaOrdem({ criado_por: "u9", criado_por_nome: "Nilton" }, nome)).toBe("");
    expect(tecnicoDaOrdem({ tecnico_usuario_id: "u1", criado_por_nome: "Nilton" }, nome)).toBe("Leonardo Andrade");
    expect(tecnicoDaOrdem({ tecnico_nome: "João (terceirizado)" })).toBe("João (terceirizado)");
    expect(tecnicoDaOrdem({ tecnico_usuario_id: "u7", tecnico_nome: "Nome gravado" }, nome)).toBe("Nome gravado");
  });
  it("guarda e mostra quem registrou", () => {
    expect(registroDaOrdem({ criado_por_nome: "Nilton", created_at: "2026-12-17" }, () => "17/12/2026")).toBe("Registrada por Nilton em 17/12/2026");
  });
  it("ordem antiga sem autoria não ganha um autor inventado", () => {
    expect(registroDaOrdem({ tecnico_usuario_id: "u1", created_at: "2026-11-03" })).toBe("");
  });
  it("ordem gerada por plano aponta o plano, não quem abriu a tela", () => {
    expect(registroDaOrdem({ plano_id: "p1", created_at: "2026-12-01" })).toBe("Gerada pelo plano preventivo");
    expect(registroDaOrdem({ plano_id: "p1", criado_por_nome: "Nilton" })).toBe("Plano preventivo registrado por Nilton");
  });
  it("chamado aberto pelo QR Code mostra o solicitante", () => {
    expect(registroDaOrdem({ solicitante: "Zelador" })).toBe("Aberta por Zelador");
  });
});

describe("gravação do técnico na ordem", () => {
  it("grava o técnico que já veio preenchido do plano na OS corretiva nova", () => {
    const rascunhoDoPlano = { tipo: "corretiva", tecnico_nome: "Leonardo Andrade" };
    expect(deveGravarTecnico(true, "Leonardo Andrade", rascunhoDoPlano)).toBe(true);
  });
  it("não regrava o técnico inalterado de uma ordem existente", () => {
    const ordemGravada = { id: "os-1", tecnico_nome: "Leonardo Andrade" };
    expect(deveGravarTecnico(false, "Leonardo Andrade", ordemGravada)).toBe(false);
  });
  it("grava quando o técnico de uma ordem existente é trocado ou removido", () => {
    const ordemGravada = { id: "os-1", tecnico_nome: "Leonardo Andrade" };
    expect(deveGravarTecnico(false, "Ana Souza", ordemGravada)).toBe(true);
    expect(deveGravarTecnico(false, null, ordemGravada)).toBe(true);
  });
});

describe("ordens da prestadora no condomínio", () => {
  const propria = { id: "a", numero: "OS-1" };
  const externa = { id: "b", numero: "OS-2026-004", prestadora_id: "e1", prestadora_nome: "ConectCon", tecnico_nome: "Leonardo Andrade" };
  it("identifica a ordem da prestadora e a empresa que realizou", () => {
    expect(ehDaPrestadora(propria)).toBe(false);
    expect(ehDaPrestadora(externa)).toBe(true);
    expect(executorDaOrdem(externa)).toBe("ConectCon · Leonardo Andrade");
    expect(executorDaOrdem({ ...externa, tecnico_nome: null })).toBe("ConectCon");
    expect(executorDaOrdem({ ...propria, tecnico_nome: "Zelador" })).toBe("Zelador");
  });
  it("junta sem repetir a mesma ordem", () => {
    expect(juntarOrdens([propria], [externa, { ...externa, id: "a" }]).map((r) => r["id"])).toEqual(["a", "b"]);
  });
});

it("sugestões de técnico sem repetir e em ordem alfabética", () => {
  expect(sugestoesTecnico(["Zeca", "ana"], [" Ana ", null, "Bruno"])).toEqual(["Ana", "Bruno", "Zeca"]);
});
it("reconhece coluna ausente só para a coluna pedida", () => {
  expect(semColuna({ code: "PGRST204", message: "Could not find the 'tecnico_nome' column" }, "tecnico_nome")).toBe(true);
  expect(semColuna({ code: "42501", message: "permission denied" }, "tecnico_nome")).toBe(false);
  expect(semColuna(null, "tecnico_nome")).toBe(false);
});
