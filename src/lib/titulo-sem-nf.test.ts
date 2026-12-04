import { describe, expect, it } from "vitest";
import { elegiveisNota } from "./titulo-fiscal";

describe("títulos elegíveis para nota fiscal em lote", () => {
  it("pula títulos marcados como Não emitir nota fiscal", () => {
    const r = elegiveisNota([{ id: "a", nao_emitir_nf: true }, { id: "b" }]);
    expect(r.elegiveis.map((t) => t["id"])).toEqual(["b"]);
    expect(r.semNf).toBe(1);
  });
  it("pula títulos com nota do sistema antigo já registrada", () => {
    const r = elegiveisNota([{ id: "a", nfe_numero: "1042" }, { id: "b", nfse_numero: "389" }, { id: "c" }]);
    expect(r.elegiveis.map((t) => t["id"])).toEqual(["c"]);
    expect(r.jaEmitidas).toBe(2);
  });
});
