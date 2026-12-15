import { describe, expect, it } from "vitest";
import { empresaSemPerfis, modelosAImportar, perfisDaEmpresa, podeAlterarPerfil, verticalDaRota, verticalDoPerfil } from "./perfil-vertical";

describe("perfil-vertical", () => {
  const modeloAdm = { id: 1, descricao: "Administrador", empresa_id: null, ordem: 1 };
  const modeloFin = { id: 4, descricao: "Financeiro", empresa_id: null, ordem: 6 };
  const sindico = { id: 5, descricao: "Síndico", empresa_id: null, ordem: 90, vertical: "condominio" };
  const admDaA = { id: 6, descricao: "administrador ", empresa_id: "emp-a", ordem: 1 };

  it("empresa sem perfis próprios ainda enxerga os modelos do sistema", () => {
    expect(perfisDaEmpresa([modeloAdm], "emp-a")).toHaveLength(1);
    expect(empresaSemPerfis([modeloAdm], "emp-a")).toBe(true);
  });
  it("empresa com perfis próprios deixa de ver os modelos corporativos", () => {
    const todos = [modeloAdm, modeloFin, sindico, admDaA];
    expect(perfisDaEmpresa(todos, "emp-a").map((p) => p.id)).toEqual([6]);
    expect(perfisDaEmpresa(todos, "emp-a", { vertical: "geral" }).map((p) => p.id)).toEqual([6]);
    expect(perfisDaEmpresa(todos, "emp-a", { modelos: true })).toHaveLength(4);
  });
  it("condomínio com perfis próprios vê só os dele", () => {
    const moradorDoCond = { id: 7, descricao: "Morador", empresa_id: "cond-1", ordem: 99, vertical: "condominio" };
    const todos = [modeloAdm, sindico, moradorDoCond];
    expect(perfisDaEmpresa(todos, "cond-1", { vertical: "condominio" }).map((p) => p.id)).toEqual([7]);
    expect(modelosAImportar(todos, "cond-1", "condominio").map((p) => p.id)).toEqual([5]);
    expect(empresaSemPerfis(todos, "cond-1", "condominio")).toBe(false);
    expect(empresaSemPerfis(todos, "cond-2", "condominio")).toBe(true);
  });
  it("importação oferece só os modelos que a empresa ainda não tem", () => {
    expect(modelosAImportar([modeloAdm, modeloFin, sindico, admDaA], "emp-a", "geral").map((p) => p.id)).toEqual([4]);
    expect(modelosAImportar([modeloAdm, modeloFin, sindico], "emp-b", "geral").map((p) => p.id)).toEqual([1, 4]);
    expect(modelosAImportar([{ ...modeloFin, status: false }], "emp-b")).toHaveLength(0);
  });
  it("empresa altera só os seus perfis; os modelos ficam com o Master", () => {
    const todos = [modeloAdm, sindico, admDaA];
    expect(podeAlterarPerfil(admDaA, todos, "emp-a", false)).toBe(true);
    expect(podeAlterarPerfil(modeloAdm, todos, "emp-a", false)).toBe(false);
    expect(podeAlterarPerfil(modeloAdm, todos, "emp-a", true)).toBe(true);
    expect(podeAlterarPerfil(admDaA, todos, "emp-b", false)).toBe(false);
  });
  it("Master (ordem 0) nunca aparece na lista", () => {
    expect(perfisDaEmpresa([{ id: 3, descricao: "Master", empresa_id: null, ordem: 0 }], "emp-a")).toHaveLength(0);
  });
  it("Síndico, Conselho, Portaria e Morador são da vertical Condomínios", () => {
    for (const d of ["Síndico", "Conselho", "Portaria", "Morador"]) expect(verticalDoPerfil({ descricao: d, ordem: 90 })).toBe("condominio");
    expect(verticalDoPerfil({ descricao: "Financeiro", ordem: 5 })).toBe("geral");
  });
  it("funções em /condominios são da vertical Condomínios", () => {
    expect(verticalDaRota("/condominios/assembleias")).toBe("condominio");
    expect(verticalDaRota("/financeiro/pagar")).toBe("geral");
  });
});
