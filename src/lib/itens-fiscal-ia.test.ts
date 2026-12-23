import { describe, expect, it } from "vitest";
import { mudancasFiscais, normalizarSugestao } from "./itens-fiscal-ia";
const sugestao = {
  ncm: "8517.62.59",
  cest: "2106400",
  origem: "0",
  cfop_padrao: "5102",
  csosn_cst: "102",
  lc116: "14.01",
  justificativa: "Revisar",
};
describe("sugestão fiscal com preservação", () => {
  it("preserva por padrão cada campo já preenchido, inclusive origem zero", () => {
    expect(
      mudancasFiscais(
        { ncm: "12345678", origem: "0", cfop_padrao: "6102", csosn_cst: "500" },
        { ncm: "85176259", cest: "2106400", origem: "1", cfop_padrao: "5102", csosn_cst: "102" },
      ),
    ).toEqual({ cest: "2106400" });
  });
  it("substitui somente com escolha explícita e nunca apaga campos", () => {
    expect(
      mudancasFiscais({ ncm: "12345678", cest: "2106400" }, { ncm: "85176259", cest: "" }, false),
    ).toEqual({ ncm: "85176259" });
  });
  it("preenche vazios e ignora valores iguais", () => {
    expect(
      mudancasFiscais(
        { ncm: null, cest: " ", cfop_padrao: "5102" },
        { ncm: "85176259", cest: "2106400", cfop_padrao: "5102" },
      ),
    ).toEqual({ ncm: "85176259", cest: "2106400" });
  });
  it("não presume regime, operação ou origem", () => {
    expect(
      normalizarSugestao(sugestao, "Produto", {
        regime: "nao_informado",
        operacao: "nao_informada",
      }),
    ).toEqual({ ncm: "85176259", cest: "2106400" });
  });
  it("não preenche campos de produto para serviços", () => {
    expect(
      normalizarSugestao(sugestao, "Serviço Recorrente", {
        regime: "simples",
        operacao: "revenda_interna",
      }),
    ).toEqual({ lc116: "14.01" });
  });
  it("valida regime e estado da operação sem inventar códigos", () => {
    expect(
      normalizarSugestao(sugestao, "Produto", {
        regime: "normal",
        operacao: "revenda_interestadual",
      }),
    ).toEqual({ ncm: "85176259", cest: "2106400" });
    expect(
      normalizarSugestao({ ...sugestao, csosn_cst: "00", cfop_padrao: "6102" }, "Produto", {
        regime: "normal",
        operacao: "revenda_interestadual",
      }),
    ).toEqual({ ncm: "85176259", cest: "2106400", cfop_padrao: "6102", csosn_cst: "00" });
  });
  it("descarta códigos malformados", () => {
    expect(
      normalizarSugestao(
        { ...sugestao, ncm: "123", cest: "abc", csosn_cst: "999", cfop_padrao: "abcd" },
        "Produto",
        { regime: "simples", operacao: "revenda_interna" },
      ),
    ).toEqual({});
  });
});
