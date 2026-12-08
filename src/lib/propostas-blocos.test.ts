import { describe, expect, it } from "vitest";
import { blocosDe } from "./propostas";

describe("blocosDe com blocos adicionais", () => {
  it("mantém blocos extras, a ordem salva e a página sem margens", () => {
    const r = blocosDe([
      { tipo: "CAPA", ativo: true, titulo: "C", conteudo: "" },
      { tipo: "PERSONALIZADO", id: "bx-1", ativo: true, titulo: "Comparativo", conteudo: "<table></table>", semMargem: true },
      { tipo: "ORCAMENTO", ativo: true, titulo: "I", conteudo: "" },
    ]);
    expect(r.map((b) => b.id ?? b.tipo).slice(0, 3)).toEqual(["CAPA", "bx-1", "ORCAMENTO"]);
    expect(r[1]?.semMargem).toBe(true);
    expect(r).toHaveLength(6);
  });
  it("descarta extras sem identificação ou repetidos", () => {
    const r = blocosDe([
      { tipo: "PERSONALIZADO", ativo: true, titulo: "x", conteudo: "" },
      { tipo: "PERSONALIZADO", id: "a", ativo: true, titulo: "x", conteudo: "" },
      { tipo: "PERSONALIZADO", id: "a", ativo: true, titulo: "y", conteudo: "" },
    ]);
    expect(r.filter((b) => b.tipo === "PERSONALIZADO")).toHaveLength(1);
  });
});
