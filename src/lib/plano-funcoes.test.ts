import { describe, expect, it } from "vitest";
import { alternarFuncao, alternarGrupo, erroPlanoFuncoes, filtrarNos, gruposFuncoesPlano, mesmaSelecao } from "./plano-funcoes";

const FUNCOES = [
  { id: "c", descricao: "Condomínios", path: "/condominios" },
  { id: "c2", descricao: "Espaços & Reservas", path: "/condominios/espacos", funcoes_pai_id: "c" },
  { id: "c1", descricao: "Chaves", path: "/condominios/chaves", funcoes_pai_id: "c" },
  { id: "c3", descricao: "Documentos", path: "/condominios/documentos", funcoes_pai_id: "c" },
  { id: "f", descricao: "Financeiro", path: "/financeiro" },
  { id: "f1", descricao: "Contas a Pagar", path: "/financeiro/pagar", funcoes_pai_id: "f" },
  { id: "a", descricao: "Atendimentos", path: "/atendimentos" },
  { id: "x", descricao: "Desligada", path: "/x", status: false },
  { id: "o", descricao: "Órfã", path: "/orfa", funcoes_pai_id: "x" },
];
const grupos = gruposFuncoesPlano(FUNCOES);
const cond = grupos.find((g) => g.vertical === "condominio")!;
const geral = grupos.find((g) => g.vertical === "geral")!;
const no = (id: string) => [...cond.nos, ...geral.nos].find((n) => n.id === id)!;

describe("funções liberadas por plano", () => {
  it("separa condomínios de administradora e ordena as telas em ordem alfabética", () => {
    expect(grupos.map((g) => g.titulo)).toEqual(["Condomínios", "Administradora e corporativo"]);
    expect(cond.nos.map((n) => n.label)).toEqual(["Condomínios", "Chaves", "Documentos", "Espaços & Reservas"]);
    expect(geral.nos.map((n) => n.label)).toEqual(["Atendimentos", "Financeiro", "Contas a Pagar", "Órfã"]);
  });

  it("não oferece função inativa e mantém a filha dela disponível", () => {
    expect(geral.nos.some((n) => n.id === "x")).toBe(false);
    expect(no("o").depth).toBe(0);
  });

  it("marcar uma aba marca o módulo dela, sem marcar as outras abas", () => {
    expect([...alternarFuncao(new Set(), no("c1"), true)].sort()).toEqual(["c", "c1"]);
  });

  it("marcar o módulo marca todas as abas; desmarcar o módulo remove todas", () => {
    const tudo = alternarFuncao(new Set(["f"]), no("c"), true);
    expect([...tudo].sort()).toEqual(["c", "c1", "c2", "c3", "f"]);
    expect([...alternarFuncao(tudo, no("c"), false)]).toEqual(["f"]);
  });

  it("desmarcar uma aba mantém o módulo e as demais abas", () => {
    expect([...alternarFuncao(new Set(["c", "c1", "c2"]), no("c1"), false)].sort()).toEqual(["c", "c2"]);
  });

  it("marcar ou limpar um grupo não mexe no outro", () => {
    const sel = alternarGrupo(new Set(["f"]), cond, true);
    expect([...sel].sort()).toEqual(["c", "c1", "c2", "c3", "f"]);
    expect([...alternarGrupo(sel, cond, false)]).toEqual(["f"]);
  });

  it("compara a seleção sem depender da ordem", () => {
    expect(mesmaSelecao(new Set(["a", "b"]), new Set(["b", "a"]))).toBe(true);
    expect(mesmaSelecao(new Set(["a"]), new Set(["a", "b"]))).toBe(false);
  });

  it("a busca mantém o módulo da aba encontrada", () => {
    expect(filtrarNos(cond.nos, "chave").map((n) => n.id)).toEqual(["c", "c1"]);
    expect(filtrarNos(cond.nos, "  ").length).toBe(cond.nos.length);
  });

  it("orienta a rodar o script quando a rotina ainda não existe", () => {
    expect(erroPlanoFuncoes({ code: "PGRST202", message: "x" })).toMatch(/conectcon-planos-funcoes\.sql/);
    expect(erroPlanoFuncoes({ code: "42501", message: "Somente o perfil Master define as funções de um plano." })).toMatch(/Master/);
  });
});
