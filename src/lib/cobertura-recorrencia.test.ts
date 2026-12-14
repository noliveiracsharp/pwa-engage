import { describe, expect, it } from "vitest";
import { coberturaMensal, farolCobertura, grupoReceita, margemContratacao, referenciaCobertura } from "./cobertura-recorrencia";

const T = (o: Record<string, unknown>) => ({ status: "pago", ...o });

describe("cobertura da recorrência", () => {
  it("cards de janeiro usam os valores de janeiro mesmo sendo futuro", () => {
    const meses = coberturaMensal([
      { tipo: "receber", valor: 75834.06, vencimento: "2027-01-10", categoria: "Mensalidade" },
      { tipo: "pagar", valor: 48453.59, vencimento: "2027-01-05", categoria: "Folha" },
      { tipo: "pagar", valor: 24480.87, vencimento: "2027-01-31", categoria: "Aluguel" },
    ], [], [], ["2027-01"], "previsto");
    expect(referenciaCobertura(meses)).toMatchObject({ mes: "2027-01", recorrente: 75834.06, folha: 48453.59, demais: 24480.87, saldoRecorrente: 2899.6, cobertura: 103.98 });
    expect(margemContratacao(meses, 10)).toBe(0);
  });
  it("intervalos usam o último mês processado, não o mês do calendário", () => {
    const meses = coberturaMensal([
      { tipo: "receber", valor: 100, vencimento: "2026-12-01", categoria: "Mensalidade" },
      { tipo: "receber", valor: 200, vencimento: "2027-04-30", categoria: "Mensalidade" },
    ], [], [], ["2027-04", "2026-12"], "previsto");
    expect(referenciaCobertura(meses)).toMatchObject({ mes: "2027-04", recorrente: 200 });
    expect(referenciaCobertura([])).toBeUndefined();
  });
  it("separa recorrente, produto e pontual; folha das demais despesas", () => {
    const titulos = [
      T({ id: "1", tipo: "receber", valor: 1000, valor_pago: 1000, pago_em: "2026-12-05", categoria: "Serviços Recorrentes (Mensais)", descricao: "Smart Access" }),
      T({ id: "2", tipo: "receber", valor: 500, valor_pago: 500, pago_em: "2026-12-06", categoria: "Venda de produtos" }),
      T({ id: "3", tipo: "receber", valor: 300, valor_pago: 300, pago_em: "2026-12-07", categoria: "Instalação" }),
      T({ id: "4", tipo: "pagar", valor: 600, valor_pago: 600, pago_em: "2026-12-05", categoria: "Folha de pagamento" }),
      T({ id: "5", tipo: "pagar", valor: 200, valor_pago: 200, pago_em: "2026-12-10", categoria: "Aluguel" }),
    ];
    const [m] = coberturaMensal(titulos, [], [], ["2026-12"], "realizado");
    expect(m).toMatchObject({ recorrente: 1000, produto: 500, pontual: 300, folha: 600, demais: 200, saldoRecorrente: 200, cobertura: 125 });
  });

  it("produto e pontual não entram na cobertura dos custos fixos", () => {
    const titulos = [
      T({ id: "1", tipo: "receber", valor: 500, valor_pago: 500, pago_em: "2026-12-05", categoria: "Mensalidade" }),
      T({ id: "2", tipo: "receber", valor: 5000, valor_pago: 5000, pago_em: "2026-12-05", categoria: "Produto" }),
      T({ id: "3", tipo: "pagar", valor: 1000, valor_pago: 1000, pago_em: "2026-12-05", categoria: "Folha" }),
    ];
    const [m] = coberturaMensal(titulos, [], [], ["2026-12"], "realizado");
    expect(m?.cobertura).toBe(50);
    expect(m?.resultadoTotal).toBe(4500);
    expect(farolCobertura(m?.cobertura ?? null)).toBe("vermelho");
  });

  it("rateio divide o título por plano conforme o item", () => {
    const titulos = [T({ id: "1", tipo: "receber", valor: 300, valor_pago: 300, pago_em: "2026-12-05" })];
    const linhas = [{ titulo_id: "1", item_id: "a", valor: 200 }, { titulo_id: "1", item_id: "b", valor: 100 }];
    const itens = [
      { id: "a", descricao: "Blindagem Core", categoria: "Serviços Recorrentes (Mensais)", tipo: "Serviço" },
      { id: "b", descricao: "Câmera IP", categoria: "Segurança Eletrônica & CFTV", tipo: "Produto" },
    ];
    const [m] = coberturaMensal(titulos, linhas, itens, ["2026-12"], "realizado");
    expect(m?.planos).toEqual({ "Blindagem Core": 200 });
    expect(m?.produto).toBe(100);
  });

  it("previsto usa vencimento e ignora cancelados", () => {
    const titulos = [
      { id: "1", tipo: "receber", valor: 800, status: "aberto", vencimento: "2027-01-10", categoria: "Mensalidade" },
      { id: "2", tipo: "receber", valor: 800, status: "cancelado", vencimento: "2027-01-10", categoria: "Mensalidade" },
    ];
    expect(coberturaMensal(titulos, [], [], ["2027-01"], "previsto")[0]?.recorrente).toBe(800);
  });

  it("margem para contratar respeita a folga de segurança", () => {
    const m = coberturaMensal([
      T({ id: "1", tipo: "receber", valor: 11000, valor_pago: 11000, pago_em: "2026-12-05", categoria: "Mensalidade" }),
      T({ id: "2", tipo: "pagar", valor: 8000, valor_pago: 8000, pago_em: "2026-12-05", categoria: "Folha" }),
    ], [], [], ["2026-12"], "realizado");
    expect(margemContratacao(m, 10)).toBe(2000);
    expect(grupoReceita("Instalação de catraca")).toBe("pontual");
  });

  it("compra de produto e terceiros não entram nas despesas fixas", () => {
    const [m] = coberturaMensal([
      T({ id: "1", tipo: "receber", valor: 1000, valor_pago: 1000, pago_em: "2026-12-05", categoria: "Mensalidade" }),
      T({ id: "2", tipo: "pagar", valor: 400, valor_pago: 400, pago_em: "2026-12-05", categoria: "Fornecedores" }),
      T({ id: "3", tipo: "pagar", valor: 100, valor_pago: 100, pago_em: "2026-12-05", categoria: "Serviços de terceiros" }),
      T({ id: "4", tipo: "pagar", valor: 500, valor_pago: 500, pago_em: "2026-12-05", categoria: "Aluguel" }),
    ], [], [], ["2026-12"], "realizado");
    expect(m).toMatchObject({ demais: 500, custoProduto: 400, custoPontual: 100, cobertura: 200, demaisCat: { Aluguel: 500 } });
  });
});
