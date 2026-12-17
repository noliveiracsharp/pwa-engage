import { describe, expect, it } from "vitest";
import { pagamentosReembolso, parcelasDoMes, proximaParcela, reembolsoNoMes, titulosPorReembolso } from "./reembolsos";

const politica = { dias: [20], corte: 0 };
const semPolitica = { dias: [], corte: 0 };

describe("quando o reembolso é pago", () => {
  it("aprovado usa as datas do Contas a Pagar: parcelas em dezembro e janeiro", () => {
    const titulos = titulosPorReembolso([
      { origem_id: "r1", parcela_n: 2, vencimento: "2027-01-20", valor: 69.7, status: "aberto" },
      { origem_id: "r1", parcela_n: 1, vencimento: "2026-12-20", valor: 69.7, status: "pago", pago_em: "2026-12-21T10:00:00Z", favorecido: "Nilton" },
      { origem_id: "r1", parcela_n: 3, vencimento: "2027-02-20", valor: 69.7, status: "cancelado" },
      { origem_id: "r2", parcela_n: 1, vencimento: "2026-12-20", valor: 10, status: "aberto" },
    ]).get("r1") ?? [];
    const p = pagamentosReembolso({ status: "aprovado", modalidade: "reembolso", valor: 139.4, parcelas: 2 }, titulos, politica, "2026-12-22");
    expect(p.map((x) => [x.n, x.total, x.vencimento, x.situacao, x.pagoEm])).toEqual([
      [1, 2, "2026-12-20", "pago", "2026-12-21"],
      [2, 2, "2027-01-20", "aberto", ""],
    ]);
    expect(p[0]?.favorecido).toBe("Nilton");
    expect(proximaParcela(p)?.n).toBe(2);
    expect(parcelasDoMes(p, "2027-01").map((x) => x.valor)).toEqual([69.7]);
  });

  it("conta vencida e não paga aparece como atrasada; pagamento parcial como parcial", () => {
    const p = pagamentosReembolso({ status: "aprovado" }, [
      { parcela_n: 1, vencimento: "2026-12-10", valor: 50, status: "aberto" },
      { parcela_n: 2, vencimento: "2027-01-10", valor: 50, status: "aberto", valor_pago: 20 },
    ], politica, "2026-12-22");
    expect(p.map((x) => x.situacao)).toEqual(["atrasado", "parcial"]);
  });

  it("pendente mostra a previsão pela política da empresa, parcela a parcela", () => {
    const p = pagamentosReembolso({ status: "pendente", modalidade: "reembolso", valor: 697, parcelas: 10 }, [], politica, "2026-12-16");
    expect(p).toHaveLength(10);
    expect(p[0]).toMatchObject({ n: 1, total: 10, vencimento: "2026-12-21", valor: 69.7, situacao: "previsto" });
    expect(p[1]?.vencimento).toBe("2027-01-21");
  });

  it("sem dias de pagamento, reprovado ou só cartão corporativo: não inventa data", () => {
    expect(pagamentosReembolso({ status: "pendente", modalidade: "reembolso", valor: 100 }, [], semPolitica, "2026-12-16")).toEqual([]);
    expect(pagamentosReembolso({ status: "reprovado", modalidade: "reembolso", valor: 100 }, [], politica, "2026-12-16")).toEqual([]);
    expect(pagamentosReembolso({ status: "pendente", modalidade: "cartao", valor: 100 }, [], politica, "2026-12-16")).toEqual([]);
    expect(pagamentosReembolso({ status: "aprovado", modalidade: "reembolso", valor: 100 }, [], politica, "2026-12-16")).toEqual([]);
  });
});

describe("filtro de mês dos reembolsos", () => {
  const registro = { data: "2026-12-13" };
  const parcelas = pagamentosReembolso({ status: "aprovado" }, [
    { parcela_n: 1, vencimento: "2026-12-20", valor: 50, status: "aberto" },
    { parcela_n: 2, vencimento: "2027-01-20", valor: 50, status: "aberto" },
  ], politica, "2026-12-16");

  it("por data da despesa mantém o gasto no mês em que aconteceu", () => {
    expect(reembolsoNoMes(registro, parcelas, "2026-12", "despesa")).toBe(true);
    expect(reembolsoNoMes(registro, parcelas, "2027-01", "despesa")).toBe(false);
  });
  it("por data de pagamento aparece em todo mês que tem parcela", () => {
    expect(reembolsoNoMes(registro, parcelas, "2026-12", "pagamento")).toBe(true);
    expect(reembolsoNoMes(registro, parcelas, "2027-01", "pagamento")).toBe(true);
    expect(reembolsoNoMes(registro, parcelas, "2027-02", "pagamento")).toBe(false);
    expect(reembolsoNoMes(registro, [], "2027-01", "pagamento")).toBe(false);
  });
  it("sem mês escolhido mostra tudo", () => {
    expect(reembolsoNoMes(registro, [], "", "pagamento")).toBe(true);
  });
});
