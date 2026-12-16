import { describe, expect, it } from "vitest";
import { calcMemoria, comissaoDisponivel, comissaoLiberada, type Papel } from "./comissoes";

describe("comissões previstas na memória da Oferta", () => {
  const papeis: Papel[] = [
    { id: "comercial", nome: "Comercial", ordem: 1, ativo: true, tipo: "pessoa", pct: { produto: 15, servico: 15, recorrente: 15 } },
    { id: "marketing", nome: "Marketing", ordem: 2, ativo: true, tipo: "fundo", pct: { produto: 5, servico: 5, recorrente: 5 } },
  ];
  const calcular = (escolhas: Record<string, string>, ps = papeis) => calcMemoria([{ natureza: "servico", venda: 1000, compra: 200 }],
    { servico: { natureza: "servico", imposto_pct: 10, outros_custos_pct: 0, base: "liquido" } }, ps, escolhas)[0]!;
  it("não informado ou sem previsão não desconta comissão", () => {
    for (const escolhas of [{}, { comercial: "", marketing: "" }, { comercial: "__none__" }]) {
      expect(calcular(escolhas).comissoes).toEqual([]);
      expect(calcular(escolhas).resultado).toBe(700);
    }
  });
  it("beneficiário informado inclui somente sua comissão", () => {
    expect(calcular({ comercial: "u1" }).total_comissoes).toBe(105);
    expect(calcular({ comercial: "u1" }).resultado).toBe(595);
  });
  it("fundo desligado não entra; ligado entra e desligar restaura o resultado", () => {
    expect(calcular({ marketing: "" }).total_comissoes).toBe(0);
    expect(calcular({ marketing: "__fundo__" }).total_comissoes).toBe(35);
    expect(calcular({ marketing: "" }).resultado).toBe(700);
  });
  it("papel inativo nunca entra mesmo com beneficiário ou fundo ligado", () => {
    expect(calcular({ comercial: "u1", marketing: "__fundo__" }, papeis.map((p) => ({ ...p, ativo: false }))).total_comissoes).toBe(0);
  });
});

describe("comissaoLiberada", () => {
  it("10.000 em 10x de 1.000, comissão 1.500: 1ª parcela paga libera 150", () => {
    expect(comissaoLiberada({ comissao: 1500, totalOferta: 10000, recebido: 1000, regra: "recebimento" })).toBe(150);
  });
  it("nada recebido não libera nada", () => {
    expect(comissaoLiberada({ comissao: 1500, totalOferta: 10000, recebido: 0, regra: "recebimento" })).toBe(0);
  });
  it("entrada de 20% libera 300 no fechamento e 120 por parcela", () => {
    expect(comissaoLiberada({ comissao: 1500, totalOferta: 10000, recebido: 0, regra: "recebimento", entradaPct: 20 })).toBe(300);
    expect(comissaoLiberada({ comissao: 1500, totalOferta: 10000, recebido: 1000, regra: "recebimento", entradaPct: 20 })).toBe(420);
  });
  it("tudo recebido libera a comissão inteira, sem passar dela", () => {
    expect(comissaoLiberada({ comissao: 1500, totalOferta: 10000, recebido: 12000, regra: "recebimento" })).toBe(1500);
  });
  it("regra fechamento libera tudo", () => {
    expect(comissaoLiberada({ comissao: 1500, totalOferta: 10000, recebido: 0, regra: "fechamento" })).toBe(1500);
  });
  it("disponível desconta o que já foi pago", () => {
    expect(comissaoDisponivel(300, 150)).toBe(150);
    expect(comissaoDisponivel(100, 150)).toBe(0);
  });
});

import { recebidoPorOferta as _rpo } from "./comissoes";
describe("recebidoPorOferta (Financeiro como fonte única)", () => {
  const tit = (n: number, status: string) => ({ tipo: "receber", origem_tipo: "oferta", origem_id: "o1", valor: 12000, status, parcela_n: n });
  it("2 de 5 parcelas baixadas = 24.000 recebidos", () => {
    const m = _rpo([tit(1, "pago"), tit(2, "pago"), tit(3, "aberto"), tit(4, "aberto"), tit(5, "aberto")]);
    expect(m.get("o1")).toBe(24000);
  });
  it("ignora marcação manual quando a oferta tem títulos", () => {
    const m = _rpo([tit(1, "aberto")], [{ orcamento_id: "o1", valor: 5000 }]);
    expect(m.get("o1")).toBe(0);
  });
  it("usa marcação manual quando não há títulos", () => {
    expect(_rpo([], [{ orcamento_id: "o2", valor: 5000 }]).get("o2")).toBe(5000);
  });
  it("ignora títulos a pagar e cancelados", () => {
    const m = _rpo([{ tipo: "pagar", origem_tipo: "oferta", origem_id: "o1", valor: 100, status: "pago" }, tit(1, "cancelado")]);
    expect(m.get("o1")).toBe(0);
  });
});

import { grupoComissao, comissaoValida } from "./comissoes";
describe("extrato de comissões", () => {
  it("cada fundo/reserva aparece separado, sem misturar em 'Sem beneficiário'", () => {
    const mk = grupoComissao({ beneficiario_id: null, papel_id: "mkt" });
    const ino = grupoComissao({ beneficiario_id: null, papel_id: "ino" });
    expect(mk.fundo).toBe(true);
    expect(mk.chave).not.toBe(ino.chave);
  });
  it("pessoa agrupa pelo beneficiário", () => {
    expect(grupoComissao({ beneficiario_id: "u1", papel_id: "com" })).toEqual({ chave: "u1", fundo: false });
  });
  it("só conta comissão de oferta em Ativação", () => {
    const ativas = new Set(["o1"]);
    expect(comissaoValida({ orcamento_id: "o1" }, (id) => ativas.has(id))).toBe(true);
    expect(comissaoValida({ orcamento_id: "o2" }, (id) => ativas.has(id))).toBe(false);
  });
});
