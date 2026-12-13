import { describe, expect, it } from "vitest";
import { destinatariosAviso, mensagemResponsaveis, situacaoPlano } from "./cond-manutencoes";

describe("situacaoPlano", () => {
  it("data passada é vencido", () => expect(situacaoPlano("2026-11-14", "2026-11-15")).toBe("vencido"));
  it("até 15 dias é próximo", () => expect(situacaoPlano("2026-11-30", "2026-11-15")).toBe("proximo"));
  it("depois de 15 dias está no prazo", () => expect(situacaoPlano("2026-12-01", "2026-11-15")).toBe("no_prazo"));
});

describe("destinatariosAviso", () => {
  it("avisa só síndico, subsíndico e gerente vigentes, sem repetir celular", () => {
    const r = destinatariosAviso([
      { nome: "Ana", cargo: "sindico_morador", celular: "(11) 98888-7777" },
      { nome: "Bia", cargo: "gerente", celular: "11988887777" },
      { nome: "Caio", cargo: "zelador", celular: "11977776666" },
      { nome: "Dani", cargo: "subsindico", celular: "11966665555", fim: "2026-01-01" },
    ], "2026-11-15");
    expect(r).toEqual([{ nome: "Ana", celular: "11988887777" }]);
  });
});

describe("mensagemResponsaveis", () => {
  it("destaca não conformidade", () => {
    const t = mensagemResponsaveis({ condominio: "C", numero: "OS-1", tipo: "preventiva", titulo: "Gerador", quando: "x", total: 6, naoConformes: 2, link: "l" });
    expect(t).toContain("2 de 6 itens NÃO conformes");
  });
});

import { observacoesComAtraso, osAtrasada } from "./cond-manutencoes";
describe("atraso de manutenção", () => {
  it("OS aberta de ontem está atrasada; de hoje ou concluída não", () => {
    expect(osAtrasada("2026-12-12T12:00:00.000Z", "agendada", "2026-12-13")).toBe(true);
    expect(osAtrasada("2026-12-13T12:00:00.000Z", "agendada", "2026-12-13")).toBe(false);
    expect(osAtrasada("2026-12-12T12:00:00.000Z", "concluida", "2026-12-13")).toBe(false);
  });
  it("usa o dia de Brasília (23h de ontem em SP não vira hoje)", () => {
    expect(osAtrasada("2026-12-13T02:00:00.000Z", "em_execucao", "2026-12-13")).toBe(true);
  });
  it("justificativa entra nas observações e no aviso", () => {
    expect(observacoesComAtraso("Trocado selo", "Peça em falta", "13/12/2026")).toBe("Trocado selo\n\n[Atraso justificado em 13/12/2026]: Peça em falta");
    expect(observacoesComAtraso("x", "  ", "d")).toBe("x");
    expect(mensagemResponsaveis({ condominio: "C", numero: "OS-1", tipo: "preventiva", titulo: "T", quando: "q", total: 0, naoConformes: 0, link: "l", atraso: "Chuva" })).toContain("⚠️ Realizada em atraso: Chuva");
  });
});
