import { describe, expect, it } from "vitest";
import {
  confirmacaoValida, erroExpurgo, operacionalOrdenado, rotuloTabela, temFaturamentoExterno, vinculosPorEmpresa,
  type DiagnosticoExpurgo,
} from "./empresa-expurgo";

const diag: DiagnosticoExpurgo = {
  empresa: { id: "1", nome: "Zipp Imobiliaria", documento: null, is_tenant: true, status: true },
  bloqueios: [], cadastros: { total: 0, nomes: [] }, usuarios: 3, logins: 3,
  operacional: [{ tabela: "usuarios", qtd: 3 }, { tabela: "atendimentos", qtd: 42 }, { tabela: "cond_reservas", qtd: 3 }],
  vinculos: [
    { tabela: "financeiro_titulos", coluna: "parceiro_id", empresa_id: "9", empresa: "ConectCon", qtd: 4, valor: 3000, acao: "apagar" },
    { tabela: "financeiro_titulos", coluna: "cliente_atendido_id", empresa_id: "9", empresa: "ConectCon", qtd: 2, valor: 2400, acao: "apagar" },
    { tabela: "atendimentos", coluna: "empresa_cliente_id", empresa_id: "9", empresa: "ConectCon", qtd: 1, valor: null, acao: "desvincular" },
    { tabela: "empresas", coluna: "administradora_id", empresa_id: null, empresa: null, qtd: 5, valor: null, acao: "desvincular" },
  ],
};

describe("expurgo de empresa", () => {
  it("expurgos exigem o nome exato da empresa; inativar não", () => {
    expect(confirmacaoValida("operacional", "Zipp Imobiliaria", "zipp imobiliaria ")).toBe(true);
    expect(confirmacaoValida("total", "Zipp Imobiliaria", "Zipp")).toBe(false);
    expect(confirmacaoValida("total", "", "")).toBe(false);
    expect(confirmacaoValida("inativar", "Zipp Imobiliaria", "")).toBe(true);
  });

  it("agrupa o faturamento por empresa somando quantidades e valores", () => {
    const g = vinculosPorEmpresa(diag);
    expect(g.map((x) => x.empresa)).toEqual(["ConectCon", "Outros cadastros"]);
    expect(g[0]?.linhas).toEqual([
      { rotulo: "Atendimentos", qtd: 1, valor: null, acao: "desvincular" },
      { rotulo: "Contas a pagar e a receber", qtd: 6, valor: 5400, acao: "apagar" },
    ]);
    expect(temFaturamentoExterno(diag)).toBe(true);
    expect(temFaturamentoExterno({ ...diag, vinculos: diag.vinculos.slice(2) })).toBe(false);
  });

  it("lista os dados próprios do maior para o menor, com nome legível para tabelas novas", () => {
    expect(operacionalOrdenado(diag)).toEqual([
      { rotulo: "Atendimentos", qtd: 42 }, { rotulo: "Condomínio: reservas", qtd: 3 }, { rotulo: "Usuários", qtd: 3 },
    ]);
    expect(rotuloTabela("sdr_leads")).toBe("Sdr leads");
  });

  it("só oferece forçar quando outra empresa depende dos dados", () => {
    expect(erroExpurgo({ code: "EX001", message: "2 registro(s)..." })).toEqual({ mensagem: "2 registro(s)...", podeForcar: true });
    expect(erroExpurgo({ code: "PGRST202", message: "x" }).mensagem).toMatch(/conectcon-empresa-expurgo\.sql/);
    const t = erroExpurgo({ code: "57014", message: "canceling statement due to statement timeout" }, { id: "abc", modo: "total", nome: "D'Ávila" });
    expect(t.podeForcar).toBe(false);
    expect(t.comandoSql).toBe("select public.fn_empresa_expurgar('abc', 'total', 'D''Ávila');");
  });
});
