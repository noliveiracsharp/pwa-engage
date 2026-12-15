import { describe, expect, it } from "vitest";
import { BANCARIO_VAZIO, chavePixExibir, chavePixNormalizada, erroChavePix, erroDadosBancarios, limparBancario, linhaConta } from "./dados-bancarios";

const d = (o: Partial<typeof BANCARIO_VAZIO>) => ({ ...BANCARIO_VAZIO, ...o });

describe("chave Pix do fornecedor", () => {
  it("copia o CPF só com números e mostra com máscara", () => {
    expect(chavePixNormalizada("cpf", "529.982.247-25")).toBe("52998224725");
    expect(chavePixExibir("cpf", "52998224725")).toBe("529.982.247-25");
  });
  it("celular vira +55 com DDD, com ou sem o 55 digitado", () => {
    expect(chavePixNormalizada("telefone", "(12) 99999-0000")).toBe("+5512999990000");
    expect(chavePixNormalizada("telefone", "+55 12 99999-0000")).toBe("+5512999990000");
    expect(chavePixExibir("telefone", "+5512999990000")).toBe("(12) 99999-0000");
  });
  it("e-mail em minúsculas e chave aleatória com os traços", () => {
    expect(chavePixNormalizada("email", " Joao@Empresa.com ")).toBe("joao@empresa.com");
    expect(chavePixNormalizada("aleatoria", "123E4567E89B12D3A456426614174000")).toBe("123e4567-e89b-12d3-a456-426614174000");
  });
  it("recusa chave que não combina com o tipo", () => {
    expect(erroChavePix("cpf", "111.111.111-11")).toMatch(/CPF/);
    expect(erroChavePix("cnpj", "529.982.247-25")).toMatch(/CNPJ/);
    expect(erroChavePix("telefone", "99999-0000")).toMatch(/DDD/);
    expect(erroChavePix("email", "joao.empresa.com")).toMatch(/e-mail/);
    expect(erroChavePix("aleatoria", "abc")).toMatch(/aleatória/);
    expect(erroChavePix("", "52998224725")).toMatch(/tipo/);
  });
  it("fornecedor sem Pix é aceito", () => {
    expect(erroChavePix("cpf", "")).toBeNull();
    expect(limparBancario(d({ pix_tipo: "cpf" })).pix_tipo).toBe("");
  });
});

describe("conta bancária do fornecedor", () => {
  it("exige banco, agência e conta juntos", () => {
    expect(erroDadosBancarios(d({ agencia: "0001" }))).toMatch(/banco, agência e conta/);
    expect(erroDadosBancarios(d({ banco_codigo: "077", agencia: "0001", conta: "12345-6" }))).toBeNull();
    expect(erroDadosBancarios(d({ banco_codigo: "000", agencia: "1", conta: "2" }))).toMatch(/nome do banco/);
  });
  it("banco escolhido sem agência nem conta não é gravado", () => {
    expect(limparBancario(d({ banco_codigo: "077", conta_tipo: "corrente" }))).toEqual(BANCARIO_VAZIO);
  });
  it("valida o documento do favorecido e monta a linha da conta", () => {
    expect(erroDadosBancarios(d({ favorecido_documento: "123" }))).toMatch(/favorecido/);
    expect(linhaConta(limparBancario(d({ banco_codigo: "077", agencia: "0001", conta: "12345-6", conta_tipo: "corrente" }))))
      .toBe("077 — Banco Inter • Ag. 0001 • Conta corrente 12345-6");
  });
});
