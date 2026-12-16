import { describe, expect, it } from "vitest";
import { acharLinhaDigitavel, formatarLinhaDigitavel, lerBoleto, lerLinhaDigitavel, lerTextoConta, lerXmlNfe, vencimentoDoFator } from "./conta-importacao";

describe("importação de contas", () => {
  it("fator 1000 = 22/02/2025 (novo ciclo)", () => {
    expect(vencimentoDoFator(1000)).toBe("2025-02-22");
    expect(vencimentoDoFator(1001)).toBe("2025-02-23");
  });
  it("fator alto é do ciclo antigo (boleto vencido antes de 2025), não uma data em 2049", () => {
    expect(vencimentoDoFator(9885, new Date("2026-12-15"))).toBe("2024-10-30");
    expect(vencimentoDoFator(1661, new Date("2026-12-15"))).toBe("2026-12-15");
  });
  it("boleto colado: aceita código de barras e linha digitável e devolve valor e vencimento", () => {
    const ref = new Date("2026-12-15");
    const barras = lerBoleto("03395988500000666539201493990000372830030102", ref);
    expect(barras).toEqual({ boleto: { tipo: "boleto", linha: "03399201429399000037928300301026598850000066653",
      codigoBarras: "03395988500000666539201493990000372830030102", valor: 666.53, vencimento: "2024-10-30" } });
    expect(lerBoleto("03399.20142 93990.000379 28300.301026 5 98850000066653", ref)).toEqual(barras);
    expect(formatarLinhaDigitavel("03399201429399000037928300301026598850000066653")).toBe("03399.20142 93990.000379 28300.301026 5 98850000066653");
  });
  it("boleto colado: um dígito trocado ou faltando é recusado", () => {
    expect(lerBoleto("03399.20142 93990.000379 28300.301026 5 98850000066654")).toHaveProperty("erro");
    expect(lerBoleto("03399.20142 93990.000378 28300.301026 5 98850000066653")).toHaveProperty("erro");
    expect(lerBoleto("03399.20142 93990.000379 28300.301026 5 9885000006665")).toHaveProperty("erro");
    expect(lerBoleto("  ")).toBeNull();
  });
  it("conta de consumo colada: confere os dígitos e lê o valor; não tem vencimento no código", () => {
    const r = lerBoleto("82670000000653301602023123106000000002830894");
    expect(r).toEqual({ boleto: { tipo: "arrecadacao", linha: "826700000001653301602021312310600001000028308948",
      codigoBarras: "82670000000653301602023123106000000002830894", valor: 65.33, vencimento: null } });
    expect(lerBoleto("826700000001 653301602021 312310600001 000028308948")).toEqual(r);
    expect(lerBoleto("826700000002 653301602021 312310600001 000028308948")).toHaveProperty("erro");
  });
  it("acha a linha digitável do PDF mesmo com CPF/CNPJ e outros números ao lado", () => {
    const texto = "Beneficiário: Jose CNPJ/CPF 111.444.777-35 03399.20142 93990.000379 28300.301026 5 98850000066653 Vencimento 30/10/2024 Valor 666,53";
    expect(acharLinhaDigitavel(texto)).toBe("03399201429399000037928300301026598850000066653");
    expect(acharLinhaDigitavel("Conta 12 826700000001 653301602021 312310600001 000028308948 total")).toBe("826700000001653301602021312310600001000028308948");
    expect(acharLinhaDigitavel("Relatório sem código")).toBeNull();
  });
  it("boleto 47 dígitos: valor e vencimento", () => {
    const r = lerLinhaDigitavel("00190.00009 01234.567890 12345.678901 1 10000000150000");
    expect(r?.tipo).toBe("boleto");
    expect(r?.valor).toBe(1500);
    expect(r?.vencimento).toBe("2025-02-22");
  });
  it("conta de consumo 48 dígitos: valor", () => {
    const r = lerLinhaDigitavel("836200000005 123400481003 000000000000 000000000000");
    expect(r?.tipo).toBe("consumo");
    expect(r?.valor).toBe(12.34);
  });
  it("PDF sem linha: usa vencimento e valor do texto", () => {
    const r = lerTextoConta("Vencimento 10/11/2026\nValor do documento R$ 1.234,56\nCNPJ 12.345.678/0001-90");
    expect(r.parcelas).toEqual([{ vencimento: "2026-11-10", valor: 1234.56 }]);
    expect(r.cnpj).toBe("12345678000190");
  });
  it("NF-e XML com duplicatas", () => {
    const xml = `<nfeProc><infNFe><ide><nNF>123</nNF><dhEmi>2026-10-01T10:00:00-03:00</dhEmi></ide><emit><CNPJ>11222333000144</CNPJ><xNome>ACME LTDA</xNome></emit>
      <total><ICMSTot><vNF>300.00</vNF></ICMSTot></total><cobr><dup><nDup>001</nDup><dVenc>2026-11-01</dVenc><vDup>150.00</vDup></dup><dup><nDup>002</nDup><dVenc>2026-12-01</dVenc><vDup>150.00</vDup></dup></cobr></infNFe></nfeProc>`;
    const r = lerXmlNfe(xml)!;
    expect(r.fornecedor).toBe("ACME LTDA");
    expect(r.numero).toBe("123");
    expect(r.parcelas).toHaveLength(2);
    expect(r.parcelas[1]).toEqual({ vencimento: "2026-12-01", valor: 150 });
  });
});
