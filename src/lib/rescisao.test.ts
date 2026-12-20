import { describe, expect, it } from "vitest";
import { alternarArea, calcularRescisao, faltasDiagnostico, diagnosticoVazio, linkRescisao, precisaValidarGestor, payloadDiagnostico } from "./rescisao";

const contrato = { inicio: "2025-05-20", vigencia_meses: 24, taxa_ativacao: 1500, aviso_dias: 30, mensalidade: 400 };

describe("calcularRescisao", () => {
  it("cobra a taxa de ativação quando cancela antes do fim da vigência", () => {
    const c = calcularRescisao(contrato, "2026-12-10");
    expect(c.dentroVigencia).toBe(true);
    expect(c.vigenciaFim).toBe("2027-05-20");
    expect(c.taxa).toBe(1500);
    expect(c.mesesCumpridos).toBe(18);
  });
  it("isenta a taxa quando a vigência já foi cumprida", () => {
    const c = calcularRescisao({ ...contrato, inicio: "2023-01-01" }, "2026-12-10");
    expect(c.dentroVigencia).toBe(false);
    expect(c.taxa).toBe(0);
  });
  it("aviso de 30 dias garante mais uma mensalidade; 60 dias garante duas", () => {
    expect(calcularRescisao(contrato, "2026-12-10").novos.filter((n) => n.categoria === "Mensalidade de contrato")).toHaveLength(1);
    expect(calcularRescisao({ ...contrato, aviso_dias: 60 }, "2026-12-10").novos.filter((n) => n.categoria === "Mensalidade de contrato")).toHaveLength(2);
    expect(calcularRescisao(contrato, "2026-12-10").dataCorte).toBe("2027-01-09");
  });
  it("não duplica mensalidade já lançada dentro do aviso e cancela as abertas após o corte", () => {
    const titulos = [
      { id: "a", vencimento: "2027-01-05", valor: 400, status: "aberto", categoria: "Mensalidade de contrato" },
      { id: "b", vencimento: "2027-02-05", valor: 400, status: "aberto", categoria: "Mensalidade de contrato" },
      { id: "c", vencimento: "2027-03-05", valor: 400, status: "pago", categoria: "Mensalidade de contrato" },
    ];
    const c = calcularRescisao(contrato, "2026-12-10", titulos);
    expect(c.novos.filter((n) => n.categoria === "Mensalidade de contrato")).toHaveLength(0);
    expect(c.cancelar.map((t) => t.id)).toEqual(["b"]);
    expect(c.totalAcerto).toBe(1500);
  });
  it("prazo indeterminado não cobra taxa e marca contrato incompleto", () => {
    const c = calcularRescisao({ ...contrato, vigencia_meses: 0 }, "2026-12-10");
    expect(c.taxa).toBe(0);
    expect(c.completo).toBe(false);
  });
  it.each(["Venda de produtos", "Implantação / Venda", "Serviço avulso", "Categoria desconhecida"])("preserva %s após o corte e não usa a parcela para reduzir o aviso", (categoria) => {
    const c = calcularRescisao(contrato, "2026-12-10", [
      { id: "aviso", vencimento: "2027-01-05", valor: 400, status: "aberto", categoria },
      { id: "depois", vencimento: "2027-02-05", valor: 400, status: "aberto", categoria },
    ]);
    expect(c.cancelar).toEqual([]);
    expect(c.novos.filter((n) => n.categoria === "Mensalidade de contrato")).toHaveLength(1);
  });
  it("só cancela a mensalidade da Oferta selecionada, preservando outro contrato e título com baixa", () => {
    const base = { vencimento: "2027-02-05", valor: 400, status: "aberto", categoria: "Mensalidade de contrato", origem_tipo: "oferta" };
    const c = calcularRescisao({ ...contrato, oferta_id: "o1" }, "2026-12-10", [
      { ...base, id: "a", origem_id: "o1" }, { ...base, id: "b", origem_id: "o2" },
      { ...base, id: "baixa", origem_id: "o1", valor_pago: 10 },
    ]);
    expect(c.cancelar.map((t) => t.id)).toEqual(["a"]);
  });
  it("contrato legado não cancela mensalidades de outras Ofertas", () => {
    const c = calcularRescisao(contrato, "2026-12-10", [{ id: "a", vencimento: "2027-02-05", valor: 400, status: "aberto", categoria: "Mensalidade", origem_tipo: "oferta", origem_id: "o1" }]);
    expect(c.cancelar).toEqual([]);
  });
});

describe("diagnóstico", () => {
  it("motivo externo com NPS abaixo de 7 pede validação do gestor", () => {
    expect(precisaValidarGestor("troca_sindico", 6)).toBe(true);
    expect(precisaValidarGestor("corte_orcamento", 7)).toBe(false);
    expect(precisaValidarGestor("atendimento", 2)).toBe(false);
  });
  it("classifica a causa raiz pelo motivo", () => {
    const p = payloadDiagnostico({ ...diagnosticoVazio(), motivo: "concorrente" });
    expect(p.classificacao).toBe("Parcialmente evitável");
    expect(p.origem_causa).toBe("Mercado");
  });
  it("exige os campos obrigatórios e o aceite", () => {
    expect(faltasDiagnostico(diagnosticoVazio())).toContain("Ciência das condições contratuais");
    expect(faltasDiagnostico({ ...diagnosticoVazio(), motivo: "outro" })).toContain("Especifique o motivo");
  });
  it("'Não houve falha' é exclusiva", () => {
    expect(alternarArea(["sla"], "nenhuma")).toEqual(["nenhuma"]);
    expect(alternarArea(["nenhuma"], "sla")).toEqual(["sla"]);
  });
  it("link público nunca usa o endereço de preview", () => {
    expect(linkRescisao("t", "https://pwa-engage.lovable.app")).toBe("https://conectcon.app/rescisao/t");
    expect(linkRescisao("t", "https://homolog.conectcon.app")).toBe("https://homolog.conectcon.app/rescisao/t");
    expect(linkRescisao("t", "https://conectcon.atendeai.co")).toBe("https://conectcon.atendeai.co/rescisao/t");
  });
});
