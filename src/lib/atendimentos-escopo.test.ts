import { describe, expect, it } from "vitest";
import { atendimentoNoEscopo } from "./atendimentos-escopo";
const base = { gestor: false, usuarioId: "ana", empresaId: "e1", participa: false, departamentoPermitido: true };
describe("visibilidade das conversas", () => {
  it("atendente vê suas conversas, não as atribuídas ao colega", () => {
    expect(atendimentoNoEscopo({ empresa_id: "e1", usuario_responsavel_id: "ana" }, base)).toBe(true);
    expect(atendimentoNoEscopo({ empresa_id: "e1", usuario_responsavel_id: "beto" }, base)).toBe(false);
  });
  it("participação conserva acesso inclusive após transferência", () => {
    expect(atendimentoNoEscopo({ empresa_id: "e1", usuario_responsavel_id: "beto" }, { ...base, participa: true, departamentoPermitido: false })).toBe(true);
  });
  it("fila sem responsável respeita o departamento", () => {
    expect(atendimentoNoEscopo({ empresa_id: "e1" }, base)).toBe(true);
    expect(atendimentoNoEscopo({ empresa_id: "e1" }, { ...base, departamentoPermitido: false })).toBe(false);
  });
  it("gestor vê equipe, mas não mistura empresas", () => {
    expect(atendimentoNoEscopo({ empresa_id: "e1", usuario_responsavel_id: "beto" }, { ...base, gestor: true })).toBe(true);
    expect(atendimentoNoEscopo({ empresa_id: "e2" }, { ...base, gestor: true })).toBe(false);
  });
  it("não presume acesso quando usuário ou empresa ainda não chegou", () => {
    expect(atendimentoNoEscopo({ empresa_id: "e1" }, { ...base, usuarioId: "" })).toBe(false);
    expect(atendimentoNoEscopo({ empresa_id: "e1" }, { ...base, empresaId: "" })).toBe(false);
  });
});
