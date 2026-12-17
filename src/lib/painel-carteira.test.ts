import { describe, expect, it } from "vitest";
import {
  corPlano, demandasPendentes, erroCarteira, estadoServico, FILTRO_VAZIO, filtrarCarteira, lerDemandas, lerPainel, planosDoCliente, resumoCarteira, SEM_CLASSIFICACAO, SEM_PLANO, textoSobreCor,
} from "./painel-carteira";

const bruto = {
  fornecedora: false, gestor: true,
  colunas: [{ item_id: "p1", nome: "Blindagem Pro", papel: "plano", descricao: "Proteção completa" }, { item_id: "s1", nome: "Smart Access", papel: "servico" }, { nome: "sem id" }],
  clientes: [
    { id: "a", nome: "Cond. Ybyrá Ltda", fantasia: "Ybyrá", classificacao: "Condomínios", cidade: "São Paulo", revendedor: "Zipp",
      contatos: { sindico: { nome: "Maria" }, gerente: null }, ativos: { p1: "#2026-0001" }, pendentes: ["s1"], laudo: "2026-05-20T00:00:00" },
    { id: "b", nome: "Indústria Sol", classificacao: "Indústria", contatos: {}, ativos: { s1: "#2" }, pendentes: ["s1"], laudo: null },
    { id: "c", nome: "Zipp", classificacao: "Administradora", ativos: null, pendentes: null },
    { id: "d", nome: "Sem Tipo", ativos: { p1: "#3" } },
  ],
};
const p = lerPainel(bruto);

describe("Painel da Carteira — regras da tela", () => {
  it("lê a resposta do banco sem quebrar com campos ausentes", () => {
    expect(p.colunas).toHaveLength(2);
    expect(p.colunas.map((k) => k.descricao)).toEqual(["Proteção completa", ""]);
    expect(p.clientes[0]).toMatchObject({ fantasia: "Ybyrá", laudo: "2026-05-20", sindico: { nome: "Maria" }, gerente: null });
    expect(p.clientes[2]).toMatchObject({ ativos: {}, pendentes: [], laudo: "" });
    expect(lerPainel(null)).toEqual({ fornecedora: false, gestor: false, colunas: [], clientes: [] });
  });

  it("serviço contratado vence pedido em aberto", () => {
    expect(estadoServico(p.clientes[0]!, "p1")).toBe("ativo");
    expect(estadoServico(p.clientes[0]!, "s1")).toBe("pendente");
    expect(estadoServico(p.clientes[1]!, "s1")).toBe("ativo");
    expect(estadoServico(p.clientes[2]!, "s1")).toBe("desligado");
  });

  it("plano do cliente considera só colunas marcadas como plano", () => {
    expect(planosDoCliente(p.clientes[0]!, p.colunas).map((k) => k.nome)).toEqual(["Blindagem Pro"]);
    expect(planosDoCliente(p.clientes[1]!, p.colunas)).toEqual([]);
  });

  it("filtra por texto sem acento, classificação e plano", () => {
    const f = (x: Partial<typeof FILTRO_VAZIO>) => filtrarCarteira(p.clientes, p.colunas, { ...FILTRO_VAZIO, ...x }).map((c) => c.id);
    expect(f({ busca: "ybyra" })).toEqual(["a"]);
    expect(f({ busca: "zipp" })).toEqual(["a", "c"]); // revendedor também é pesquisado
    expect(f({ classificacao: "Indústria" })).toEqual(["b"]);
    expect(f({ classificacao: SEM_CLASSIFICACAO })).toEqual(["d"]);
    expect(f({ plano: "p1" })).toEqual(["a", "d"]);
    expect(f({ plano: SEM_PLANO })).toEqual(["b", "c"]);
  });

  it("resumo conta adoção por serviço e pedidos em aberto", () => {
    const r = resumoCarteira(p.clientes, p.colunas);
    expect(r).toMatchObject({ clientes: 4, comPlano: 2, pedidos: 1 });
    expect(r.porColuna.map((k) => [k.nome, k.ativos, k.pct])).toEqual([["Blindagem Pro", 2, 50], ["Smart Access", 1, 25]]);
    expect(resumoCarteira([], p.colunas).porColuna[0]!.pct).toBe(0);
  });

  it("badge conta demandas abertas, inclusive do revendedor e em Oferta", () => {
    const d = lerDemandas([
      { id: "1", situacao: "pendente", pode_resolver: true }, { id: "2", situacao: "pendente", pode_resolver: false },
      { id: "3", situacao: "em_oferta", pode_resolver: true }, { id: "4", situacao: "???", pode_resolver: true }, { situacao: "pendente" },
    ]);
    expect(d).toHaveLength(4);
    expect(demandasPendentes(d)).toBe(4);
    expect(demandasPendentes(lerDemandas([{ id: "5", situacao: "concluida" }, { id: "6", situacao: "descartada" }]))).toBe(0);
  });

  it("cor do plano: aceita só código de cor, e só em plano; texto sempre legível", () => {
    expect(corPlano("#7c3aed")).toBe("#7C3AED");
    expect(corPlano("abc")).toBe("#AABBCC");
    expect(corPlano("vermelho")).toBe("");
    expect(corPlano("#12345")).toBe("");
    const c = lerPainel({ colunas: [
      { item_id: "p", papel: "plano", cor: "#2563eb" }, { item_id: "q", papel: "plano", cor: "url(x)" }, { item_id: "s", papel: "servico", cor: "#2563EB" },
    ] }).colunas;
    expect(c.map((k) => k.cor)).toEqual(["#2563EB", "", ""]);
    expect(textoSobreCor("#7C3AED")).toBe("#FFFFFF");
    expect(textoSobreCor("#475569")).toBe("#FFFFFF");
    expect(textoSobreCor("#FDE047")).toBe("#111827");
    expect(textoSobreCor("#FFFFFF")).toBe("#111827");
  });

  it("orienta a instalar o script quando o banco ainda não tem o painel", () => {
    expect(erroCarteira({ code: "PGRST202", message: "x" })).toMatch(/conectcon-painel-carteira\.sql/);
    expect(erroCarteira({ message: "Este cliente não faz parte da sua carteira." })).toBe("Este cliente não faz parte da sua carteira.");
  });
});
