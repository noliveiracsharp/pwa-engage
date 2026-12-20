import { describe, expect, it } from "vitest";
import { atendimentoNoEscopo, avisoParticipacaoRecusada, planoMudancaDepartamento } from "./atendimentos-escopo";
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

describe("mudança de departamento pelo chat", () => {
  it("sair da Triagem mantém quem assumiu como responsável e não depende da participação", () => {
    const p = planoMudancaDepartamento({ origem: "", destino: "suporte", responsavel: "ana", usuarioId: "ana" });
    expect(p).toMatchObject({ classificacao: true, transferencia: false, liberaResponsavel: false, exigeParticipacao: false, tentaParticipacao: false, avisaEquipe: false });
  });
  it("classificar sem ter assumido avisa a nova equipe e apenas tenta registrar a participação", () => {
    const p = planoMudancaDepartamento({ origem: "", destino: "suporte", responsavel: "", usuarioId: "ana" });
    expect(p).toMatchObject({ liberaResponsavel: false, exigeParticipacao: false, tentaParticipacao: true, avisaEquipe: true });
  });
  it("transferir entre departamentos libera o responsável e exige a participação", () => {
    const p = planoMudancaDepartamento({ origem: "suporte", destino: "comercial", responsavel: "ana", usuarioId: "ana" });
    expect(p).toMatchObject({ transferencia: true, liberaResponsavel: true, exigeParticipacao: true, avisaEquipe: true });
  });
  it("mover de etapa no mesmo departamento não mexe em responsável nem participação", () => {
    const p = planoMudancaDepartamento({ origem: "suporte", destino: "suporte", responsavel: "ana", usuarioId: "ana" });
    expect(p).toMatchObject({ trocou: false, liberaResponsavel: false, exigeParticipacao: false, tentaParticipacao: false, avisaEquipe: false });
  });
  it("aviso identifica recusa por regra de acesso", () => {
    expect(avisoParticipacaoRecusada({ code: "42501" })).toContain("regra de acesso");
    expect(avisoParticipacaoRecusada({ code: "23503" })).not.toContain("regra de acesso");
  });
});
