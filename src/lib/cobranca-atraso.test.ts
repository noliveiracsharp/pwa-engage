import { describe, expect, it } from "vitest";
import { encargosCobranca, pixDinamico, statusCobrancaAtual } from "./cobranca-atraso";
import { crc16, gerarPixCopiaECola } from "./pix";

const titulo = { valor: 351.53, vencimento: "2026-12-01", status: "aberto", cobranca_status: "registrado" };
const conta = { multa_percentual: 2, juros_mensal_percentual: 1 };
describe("cobrança vencida", () => {
  it("aplica multa uma vez e juros simples proporcionais aos dias", () => {
    expect(encargosCobranca(titulo, conta, "2026-12-21")).toEqual({ saldo: 351.53, dias: 20, multa: 7.03, juros: 2.34, total: 360.90 });
  });
  it("não cobra encargos no vencimento nem antes", () => {
    for (const hoje of ["2026-12-01", "2026-11-30"]) expect(encargosCobranca(titulo, conta, hoje).total).toBe(351.53);
  });
  it("usa somente o saldo restante no pagamento parcial", () => {
    expect(encargosCobranca({ ...titulo, valor: 1000, valor_pago: 400 }, conta, "2026-12-31")).toEqual({ saldo: 600, dias: 30, multa: 12, juros: 6, total: 618 });
  });
  it("não gera saldo para título quitado ou cancelado", () => {
    for (const status of ["pago", "cancelado"]) expect(encargosCobranca({ ...titulo, status }, conta, "2026-12-21").total).toBe(0);
    expect(encargosCobranca({ ...titulo, cobranca_status: "pago" }, conta, "2026-12-21").total).toBe(0);
  });
  it("cancelar apenas o boleto não cancela a dívida do título", () => {
    for (const status of ["cancelado", "baixado"]) expect(encargosCobranca({ ...titulo, cobranca_status: status }, conta, "2026-12-21").total).toBe(360.90);
  });
  it("não inventa taxas nem atraso com data inválida", () => {
    expect(encargosCobranca(titulo, undefined, "2026-12-21").total).toBe(351.53);
    expect(encargosCobranca({ ...titulo, vencimento: "" }, conta, "2026-12-21").dias).toBe(0);
  });
  it("conta dias entre meses e anos sem influência do horário", () => {
    expect(encargosCobranca({ ...titulo, vencimento: "2026-12-31" }, conta, "2027-01-01").dias).toBe(1);
  });
  it("exibe vencido sem converter títulos não emitidos ou situações finais", () => {
    expect(statusCobrancaAtual("registrado", titulo, "2026-12-21")).toBe("vencido");
    expect(statusCobrancaAtual("", titulo, "2026-12-21")).toBe("");
    for (const status of ["pago", "cancelado", "baixado"]) expect(statusCobrancaAtual(status, titulo, "2026-12-21")).toBe(status);
  });
  it("Pix estático contém o total atualizado com CRC válido; dinâmico é reconhecido", () => {
    const pix = gerarPixCopiaECola({ chave: "teste@example.test", nome: "Empresa", cidade: "Taubate", valor: encargosCobranca(titulo, conta, "2026-12-21").total });
    expect(pix).toContain("5406360.90");
    expect(pix.slice(-4)).toBe(crc16(pix.slice(0, -4)));
    expect(pixDinamico(pix)).toBe(false);
    expect(pixDinamico("000201010212" )).toBe(true);
  });
});