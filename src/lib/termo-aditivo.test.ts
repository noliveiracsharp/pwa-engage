import { describe, expect, it } from "vitest";
import { aplicarTags, gerarContratoModular } from "@/lib/propostas";

const orc = { tipo_instrumento: "termo_aditivo", contrato_origem_numero: "2026-0007", contrato_origem_data: "2026-10-07", vigencia_meses: 12 };
const ctx = { orcamento: orc, linhas: [{ item_id: "i1", natureza: "recorrente" }], itens: [{ id: "i1", descricao: "Módulo Smart Access" }] };

describe("Oferta de upsell como Termo Aditivo", () => {
  it("troca as condições gerais pelo aditivo com ratificação do contrato principal", () => {
    const html = aplicarTags(gerarContratoModular({ ...ctx, anexos: [] }), ctx);
    expect(html).not.toContain("Condições gerais de prestação");
    expect(html).toContain("Contrato Principal n.º 2026-0007");
    expect(html).toContain("Permanecem válidas, vigentes e inalteradas");
    expect(html).toContain("Módulo Smart Access");
  });
  it("Oferta comum continua com o contrato integral", () => {
    const html = gerarContratoModular({ ...ctx, orcamento: { vigencia_meses: 12 }, anexos: [] });
    expect(html).toContain("Condições gerais de prestação");
  });
});
