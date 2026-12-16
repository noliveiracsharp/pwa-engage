import { describe, expect, it } from "vitest";
import { condServicoVazia, condicoesDoCronograma, cronogramaFornecedor, cronogramaServicos, cronogramaTerceiro, servicoSeparado, terceirosAvulsos } from "./oferta-cronogramas";

describe("cronogramas da Oferta", () => {
  const linha = { item_id: "p47", natureza: "servico", execucao: "terceiro", fornecedor_id: "f", custo: 15000, dt_inicio_faturamento: "2026-12-20" };
  const cliente = cronogramaServicos([{ linha: "a", sid: "p47#1", descricao: "Instalação", pagador: "", valor: 26315.79,
    inicio: "2026-12-20", parcelas: 4, cond: { ...condServicoVazia(), entrada: "40" } }]);
  it("espelha entrada de 40% e três parcelas sobre o custo de R$ 15.000", () => {
    const r = cronogramaFornecedor({ fornecedor: "f", linhas: [linha], condicao: { modo: "espelhar", parcelas: "1", primeira: "", obs: "", terceiros: { f: { parcelas: "1", primeira: "2026-01-01" } } },
      gerais: [{ numero: 1, valor: 99999, vencimento: "2026-01-01" }], servicos: cliente, dataPadrao: "2026-12-01" });
    expect(r.map((p) => [p.vencimento, p.valor])).toEqual([["2026-12-20", 6000], ["2027-01-20", 3000], ["2027-02-20", 3000], ["2027-03-20", 3000]]);
  });
  it("espelha ajustes manuais e não inclui o cronograma de outro fornecedor", () => {
    const outro = { ...linha, item_id: "outro", fornecedor_id: "g", custo: 8000 };
    const alterado = cliente.map((p) => ({ ...p, vencimento: p.numero === 4 ? "2027-04-02" : p.vencimento }));
    const r = cronogramaFornecedor({ fornecedor: "f", linhas: [linha, outro], condicao: { modo: "espelhar", parcelas: "1", primeira: "", obs: "" },
      gerais: [], servicos: [...alterado, { numero: 1, sid: "outro#1", valor: 9000, vencimento: "2028-01-01" }], dataPadrao: "2026-12-01" });
    expect(r).toHaveLength(4);
    expect(r[3]).toEqual({ numero: 4, valor: 3000, vencimento: "2027-04-02" });
    expect(r.reduce((s, p) => s + p.valor, 0)).toBe(15000);
  });
  it("preserva custo e datas por serviço ao agrupar um mesmo fornecedor", () => {
    const segundo = { ...linha, item_id: "segundo", custo: 1000 };
    const r = cronogramaFornecedor({ fornecedor: "f", linhas: [linha, segundo], condicao: { modo: "espelhar", parcelas: "1", primeira: "", obs: "" },
      gerais: [], servicos: [...cliente, { numero: 1, sid: "segundo#1", valor: 2000, vencimento: "2027-05-10" }], dataPadrao: "2026-12-01" });
    expect(r.map((p) => p.valor)).toEqual([6000, 3000, 3000, 3000, 1000]);
    expect(r[4]?.vencimento).toBe("2027-05-10");
  });
  it("à vista e personalizado mantêm as escolhas próprias do fornecedor", () => {
    const base = { fornecedor: "f", linhas: [linha], gerais: [], servicos: cliente, dataPadrao: "2026-12-01" };
    expect(cronogramaFornecedor({ ...base, condicao: { modo: "avista", parcelas: "4", primeira: "2026-12-22", obs: "" } })).toEqual([{ numero: 1, valor: 15000, vencimento: "2026-12-22" }]);
    expect(cronogramaFornecedor({ ...base, condicao: { modo: "personalizado", parcelas: "4", primeira: "", obs: "", terceiros: { f: { parcelas: "2", primeira: "2027-01-10" } } } }).map((p) => [p.vencimento, p.valor]))
      .toEqual([["2027-01-10", 7500], ["2027-02-10", 7500]]);
  });
  it("serviço avulso com início de cobrança sai do parcelamento geral", () => {
    expect(servicoSeparado({ natureza: "servico", dt_inicio_faturamento: "2026-12-25" })).toBe(true);
    expect(servicoSeparado({ natureza: "servico", dt_inicio_faturamento: "" })).toBe(false);
    expect(servicoSeparado({ natureza: "produto", dt_inicio_faturamento: "2026-12-25" })).toBe(false);
  });
  it("recebimento do serviço separado em N parcelas a partir do início", () => {
    const r = cronogramaServicos([{ linha: "a", descricao: "Instalação", pagador: "", valor: 900, inicio: "2026-12-25", parcelas: 3 }]);
    expect(r.map((p) => p.valor)).toEqual([300, 300, 300]);
    expect(r[2]!.vencimento).toBe("2027-02-25");
  });
  it("serviço avulso aceita entrada própria e guarda a condição para recarregar", () => {
    const cond = { forma: "Pix", entrada_tipo: "valor" as const, entrada: "500", fixas: {}, datas: { 3: "2027-03-10" } };
    const r = cronogramaServicos([{ linha: "a", sid: "i1#1", descricao: "Instalação", pagador: "", valor: 900, inicio: "2026-12-25", parcelas: 3, cond }]);
    expect(r.map((p) => p.valor)).toEqual([500, 200, 200]);
    expect(r[2]!.vencimento).toBe("2027-03-10");
    const back = condicoesDoCronograma(r)["i1#1"]!;
    expect(back.forma).toBe("Pix");
    expect(back.entrada).toBe("500");
    expect(back.datas).toEqual({ 3: "2027-03-10" });
  });
  it("fornecedor terceirizado paga a partir do início do serviço quando não há data", () => {
    const t = terceirosAvulsos([
      { natureza: "servico", execucao: "terceiro", fornecedor_id: "f1", custo: 6400, dt_inicio_faturamento: "2026-12-25" },
      { natureza: "recorrente", execucao: "terceiro", fornecedor_id: "f1", custo: 100, dt_inicio_faturamento: "" },
    ]);
    expect(t).toEqual([{ fornecedor: "f1", custo: 6400, inicio: "2026-12-25" }]);
    const ps = cronogramaTerceiro(6400, { parcelas: "2", primeira: "" }, "2026-12-25", "2026-11-01");
    expect(ps.map((p) => [p.vencimento, p.valor])).toEqual([["2026-12-25", 3200], ["2027-01-25", 3200]]);
  });
});

describe("modos do serviço avulso", () => {
  it("com juros aplica tabela Price e comodato cobra só a taxa", () => {
    const base = { linha: "a", sid: "s#1", descricao: "X", pagador: "", valor: 1000, inicio: "2026-12-10", parcelas: 2 };
    const j = cronogramaServicos([{ ...base, cond: { ...condServicoVazia(), modo: "com_juros", juros: "10" } }]);
    expect(j.map((p) => p.valor)).toEqual([576.19, 576.19]);
    const c = cronogramaServicos([{ ...base, cond: { ...condServicoVazia(), modo: "comodato", taxa_instalacao: "300" } }]);
    expect(c.reduce((s, p) => s + p.valor, 0)).toBe(300);
  });
});

describe("produtos de ambiente com pagamento próprio", () => {
  it("guarda parcelas e 1º vencimento do bloco de produtos para recarregar", () => {
    const cond = { forma: "Boleto", entrada_tipo: "percentual" as const, entrada: "", fixas: {}, datas: {}, parcelas: "4", inicio: "2026-12-10" };
    const r = cronogramaServicos([{ linha: "prod:Ambiente 2", sid: "prod:Ambiente 2", descricao: "Produtos", pagador: "", valor: 1000, inicio: cond.inicio, parcelas: 4, cond }]);
    expect(r.map((p) => p.valor)).toEqual([250, 250, 250, 250]);
    const back = condicoesDoCronograma(r)["prod:Ambiente 2"]!;
    expect(back.parcelas).toBe("4");
    expect(back.inicio).toBe("2026-12-10");
  });
});
