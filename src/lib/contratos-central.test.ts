import { describe, expect, it } from "vitest";
import { caminhoPdf, chaveContrato, erroLegado, erroPdf, resumoItens, situacaoContrato, somaLegado } from "./contratos-central";

describe("Central de contratos — regras", () => {
  it("a mensalidade do contrato anterior é a soma dos serviços", () => {
    expect(somaLegado([{ item_id: "a", valor: "1500" }, { item_id: "b", valor: "997.10" }])).toBe(2497.1);
    expect(somaLegado([])).toBe(0);
  });
  it("exige início, serviço, valor e não repete serviço", () => {
    expect(erroLegado([{ item_id: "a", valor: "10" }], "")).toMatch(/início/);
    expect(erroLegado([], "2024-01-01")).toMatch(/ao menos um serviço/);
    expect(erroLegado([{ item_id: "", valor: "10" }], "2024-01-01")).toMatch(/Escolha o serviço/);
    expect(erroLegado([{ item_id: "a", valor: "0" }], "2024-01-01")).toMatch(/valor mensal/);
    expect(erroLegado([{ item_id: "a", valor: "1" }, { item_id: "a", valor: "2" }], "2024-01-01")).toMatch(/mais de uma vez/);
    expect(erroLegado([{ item_id: "a", valor: "1" }, { item_id: "b", valor: "2" }], "2024-01-01")).toBeNull();
  });
  it("resume os serviços com os recorrentes primeiro", () => {
    const it_ = (descricao: string, recorrente: boolean) => ({ item_id: null, descricao, quantidade: 1, valor: 1, recorrente });
    expect(resumoItens([it_("Câmera", false), it_("Core", true), it_("Smart Shield", true)])).toBe("Core + Smart Shield + Câmera");
    expect(resumoItens([it_("A", true), it_("B", true), it_("C", true), it_("D", true)])).toBe("A + B + C +1");
    expect(resumoItens(undefined)).toBe("");
  });
  it("situação e chave da contratação", () => {
    expect(situacaoContrato({ apto: true })).toBe("ativo");
    expect(situacaoContrato({ apto: true, em_analise: true })).toBe("analise");
    expect(situacaoContrato({ apto: true, rescindido: true, em_analise: true })).toBe("rescindido");
    expect(situacaoContrato({ apto: false })).toBe("pontual");
    expect(chaveContrato({ oferta_id: "x" })).toBe("x");
    expect(chaveContrato({ oferta_id: null })).toBe("legado");
  });
  it("só aceita PDF de até 20 MB e monta o caminho por empresa e cliente", () => {
    expect(erroPdf({ name: "c.pdf", type: "application/pdf", size: 1000 })).toBeNull();
    expect(erroPdf({ name: "c.docx", type: "application/msword", size: 1000 })).toMatch(/PDF/);
    expect(erroPdf({ name: "c.pdf", type: "application/pdf", size: 0 })).toMatch(/vazio/);
    expect(erroPdf({ name: "c.pdf", type: "application/pdf", size: 21 * 1024 * 1024 })).toMatch(/20 MB/);
    expect(caminhoPdf("e", "c", "legado", "1")).toBe("e/c/legado-1.pdf");
  });
});
