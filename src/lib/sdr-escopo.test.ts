import { describe, expect, it } from "vitest";
import { SEM_RESPONSAVEL, TODOS_RESPONSAVEIS, filtrarPorResponsavel, opcoesResponsavel, resumoEnvioFila } from "./sdr-escopo";

const usuarios = [
  { id: "u2", nome: "Érica", empresa_id: "e1" }, { id: "u1", nome: "Bruno", empresa_id: "e1" },
  { id: "u3", nome: "Inativo", empresa_id: "e1", status: false }, { id: "u4", nome: "De fora", empresa_id: "e2" },
];
const fila = [{ id: 1, responsavel_id: "u1" }, { id: 2, responsavel_id: null }, { id: 3, responsavel_id: "u2" }];

describe("Radar de Leads: responsável", () => {
  it("lista só usuários ativos da empresa, em ordem alfabética", () => {
    expect(opcoesResponsavel(usuarios, "e1")).toEqual([{ id: "u1", nome: "Bruno" }, { id: "u2", nome: "Érica" }]);
    expect(opcoesResponsavel(usuarios, null)).toEqual([]);
  });
  it("filtra por todos, sem responsável ou por pessoa", () => {
    expect(filtrarPorResponsavel(fila, TODOS_RESPONSAVEIS)).toHaveLength(3);
    expect(filtrarPorResponsavel(fila, SEM_RESPONSAVEL).map((l) => l["id"])).toEqual([2]);
    expect(filtrarPorResponsavel(fila, "u2").map((l) => l["id"])).toEqual([3]);
  });
  it("explica o que entrou e o que já estava na fila", () => {
    expect(resumoEnvioFila(3, 0)).toBe("3 empresa(s) enviada(s) para a fila do SDR.");
    expect(resumoEnvioFila(2, 1)).toBe("2 empresa(s) enviada(s) para a fila do SDR · 1 já estava(m) na fila.");
    expect(resumoEnvioFila(0, 2)).toBe("2 já estava(m) na fila com outro responsável.");
  });
});
