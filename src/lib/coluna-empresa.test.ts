import { describe, expect, it } from "vitest";
import { marcarSemEmpresa, semColunaEmpresa, tabelaSemEmpresa } from "./coluna-empresa";

describe("tabelas filhas sem empresa_id", () => {
  it("reconhece a recusa do filtro de empresa (caso do checklist e das fotos do laudo)", () => {
    expect(semColunaEmpresa({ code: "42703", message: "column fn_lista_laudos_itens.empresa_id does not exist" })).toBe(true);
    expect(semColunaEmpresa({ code: "42703", message: 'column "empresa_id" does not exist' })).toBe(true);
  });
  it("não trata outros erros como ausência da coluna", () => {
    expect(semColunaEmpresa(null)).toBe(false);
    expect(semColunaEmpresa({ code: "42703", message: "column fn_lista_laudos_itens.id does not exist" })).toBe(false);
    expect(semColunaEmpresa({ code: "42501", message: "permission denied for table laudos_itens (empresa_id)" })).toBe(false);
    expect(semColunaEmpresa({ code: "PGRST202", message: "Could not find the function fn_lista_x" })).toBe(false);
  });
  it("lembra a tabela para não repetir o filtro recusado", () => {
    expect(tabelaSemEmpresa("laudos_itens_teste")).toBe(false);
    marcarSemEmpresa("laudos_itens_teste");
    expect(tabelaSemEmpresa("laudos_itens_teste")).toBe(true);
  });
});
