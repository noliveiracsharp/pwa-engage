import { describe, it, expect } from "vitest";
import { custoHoraTecnica, custoServico, dadosPerfilCusto, margemNoPreco, mediaCustosFixos, pontoEquilibrio, precificarServico } from "./precificacao";

describe("precificação", () => {
  it("hora técnica: R$3.000 + 70% encargos, 176h a 70% → R$41,40", () => {
    expect(custoHoraTecnica({ salario: 3000, encargosPct: 70, beneficios: 0, horasMes: 176, eficienciaPct: 70 })).toBe(41.4);
  });
  it("hora técnica sem horas faturáveis é indefinida", () => {
    expect(custoHoraTecnica({ salario: 3000, encargosPct: 70, beneficios: 0, horasMes: 176, eficienciaPct: 0 })).toBeNull();
  });
  it("custo do serviço soma horas × custo/hora + extras", () => {
    expect(custoServico(3, 42.5, 20)).toBe(147.5);
  });
  it("ponto de equilíbrio: fixas 30 mil com MC 40% → 75 mil", () => {
    expect(pontoEquilibrio(100000, 60000, 30000)).toEqual({ mc: 40000, mcPct: 40, pe: 75000 });
  });
  it("sem margem de contribuição não há ponto de equilíbrio", () => {
    expect(pontoEquilibrio(100, 120, 50).pe).toBeNull();
  });
});

describe("preço do serviço", () => {
  const base = {
    salario: 3000, encargosPct: 70, beneficios: 0, horasMes: 176, eficienciaPct: 70,
    custosFixosMes: 12320, pessoasProdutivas: 2, horasServico: 4, extras: 50,
    impostoPct: 13, comissaoPct: 5, taxaPct: 1, inadimplenciaPct: 1, margemPct: 20,
  };
  it("soma mão de obra, estrutura rateada e extras; preço mínimo e ideal por dentro", () => {
    // hora 41,40; estrutura 12.320 ÷ (2 × 123,2 h) = 50,00/h; custo = 165,60 + 200 + 50
    expect(precificarServico(base)).toEqual({
      custoHora: 41.4, rateioHora: 50, maoDeObra: 165.6, rateio: 200, extras: 50, custoTotal: 415.6,
      deducoesPct: 20, precoMinimo: 519.5, precoIdeal: 692.67, lucroIdeal: 138.53, margemCadastroPct: 27,
    });
  });
  it("sem estrutura informada o custo é só hora técnica e extras", () => {
    expect(precificarServico({ ...base, custosFixosMes: 0 })?.custoTotal).toBe(215.6);
  });
  it("o preço mínimo não dá lucro e o ideal entrega a margem pedida", () => {
    const p = precificarServico(base)!;
    expect(margemNoPreco(p.precoMinimo!, p.custoTotal, p.deducoesPct)).toBe(0);
    expect(margemNoPreco(p.precoIdeal!, p.custoTotal, p.deducoesPct)).toBe(20);
  });
  it("preço de mercado abaixo do mínimo mostra margem negativa", () => {
    expect(margemNoPreco(400, 415.6, 20)).toBe(-23.9);
  });
  it("percentuais que somam 100% ou mais não geram preço", () => {
    expect(precificarServico({ ...base, margemPct: 80 })?.precoIdeal).toBeNull();
    expect(precificarServico({ ...base, impostoPct: 95 })?.precoMinimo).toBeNull();
  });
  it("sem salário ou sem horas não há cálculo", () => {
    expect(precificarServico({ ...base, salario: 0 })).toBeNull();
    expect(precificarServico({ ...base, horasServico: 0 })).toBeNull();
  });
  it("média do Financeiro ignora meses sem movimento e separa a folha", () => {
    expect(mediaCustosFixos([{ folha: 10000, demais: 4000 }, { folha: 0, demais: 0 }, { folha: 12000, demais: 6000 }]))
      .toEqual({ estrutura: 5000, folha: 11000, meses: 2 });
    expect(mediaCustosFixos([{ folha: 0, demais: 0 }])).toBeNull();
  });
  it("perfil salvo guarda só números válidos dos campos conhecidos", () => {
    expect(dadosPerfilCusto({ salario: "3000", encargos: "70,5", margem: -1, horas: "4", comissao: "abc", taxa: "" }))
      .toEqual({ salario: "3000", encargos: "70.5" });
  });
});
