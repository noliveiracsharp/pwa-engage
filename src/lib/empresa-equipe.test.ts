import { describe, expect, it } from "vitest";
import { abasDoTopoEmpresas, ehTelaDaEmpresa, escopoEquipe } from "./empresa-equipe";

describe("abas de equipe na ficha da empresa", () => {
  it("Colaboradores, perfis, fluxos e pessoas são da empresa; Funções é do sistema", () => {
    for (const p of ["/usuarios", "/perfil", "/fluxos", "/pessoas"]) expect(ehTelaDaEmpresa(p)).toBe(true);
    expect(ehTelaDaEmpresa("/funcoes")).toBe(false);
    expect(ehTelaDaEmpresa("/instancias")).toBe(false);
  });
  it("Master trabalha na empresa que abriu", () => {
    expect(escopoEquipe({ empresaId: "zipp", operadora: true, isMaster: true, minhaEmpresaId: "conectcon" })).toBe("contexto");
  });
  it("quem não é Master só vê a equipe da própria empresa, nunca a de outra", () => {
    expect(escopoEquipe({ empresaId: "a", operadora: true, isMaster: false, minhaEmpresaId: "a" })).toBe("propria");
    expect(escopoEquipe({ empresaId: "filial", operadora: true, isMaster: false, minhaEmpresaId: "a" })).toBeNull();
    expect(escopoEquipe({ empresaId: "a", operadora: true, isMaster: false, minhaEmpresaId: "" })).toBeNull();
  });
  it("empresa nova ou que não usa o sistema (cliente, condomínio) não tem essas abas", () => {
    expect(escopoEquipe({ empresaId: "", operadora: true, isMaster: true, minhaEmpresaId: "a" })).toBeNull();
    expect(escopoEquipe({ empresaId: "cli", operadora: false, isMaster: true, minhaEmpresaId: "a" })).toBeNull();
  });
  it("as telas da empresa saem do topo de Empresas; Funções continua", () => {
    const abas = ["/usuarios", "/perfil", "/fluxos", "/pessoas", "/funcoes"].map((path) => ({ path }));
    expect(abasDoTopoEmpresas(abas, { podeAbrirLista: true, isMaster: true, minhaEmpresaNaLista: false })).toEqual([{ path: "/funcoes" }]);
    expect(abasDoTopoEmpresas(abas, { podeAbrirLista: true, isMaster: false, minhaEmpresaNaLista: true })).toEqual([{ path: "/funcoes" }]);
  });
  it("quem não consegue abrir a própria empresa na lista mantém as abas no topo", () => {
    const abas = [{ path: "/usuarios" }, { path: "/pessoas" }];
    expect(abasDoTopoEmpresas(abas, { podeAbrirLista: false, isMaster: false, minhaEmpresaNaLista: true })).toEqual(abas);
    expect(abasDoTopoEmpresas(abas, { podeAbrirLista: true, isMaster: false, minhaEmpresaNaLista: false })).toEqual(abas);
  });
});
