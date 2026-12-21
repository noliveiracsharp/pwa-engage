import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { gerarPixCopiaECola } from "./pix";
import { encargosCobranca } from "./cobranca-atraso";
import type { Row } from "./row";

const codigo = readFileSync(new URL("../../supabase/external/cobranca-regua-v26.ts", import.meta.url), "utf8");
const trecho = codigo.slice(codigo.indexOf("function camposPix"), codigo.indexOf("async function enviarCobrancaManual"));
const javascript = ts.transpileModule(trecho, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const conta = { multa_percentual: 2, juros_mensal_percentual: 1 };
const titulo = { id: "titulo", empresa_id: "empresa", conta_bancaria_id: "conta", valor: 351.53, status: "aberto", vencimento: "2026-12-01", descricao: "Serviço", pix_copia_cola: gerarPixCopiaECola({ chave: "teste@example.test", nome: "Empresa", cidade: "Taubate", valor: 351.53 }) };
function motor(hoje = "2026-12-21", falha = false) {
  const admin = { rpc: vi.fn().mockResolvedValue({ data: falha ? null : conta, error: falha ? { message: "falha" } : null }) };
  const atualizar = new Function("admin", "agoraSP", "DATA", "BRL", `${javascript}; return tituloPixAtualizado;`)(admin, () => ({ hoje }), (v: string) => v, (v: number) => v.toFixed(2)) as (t: Row) => Promise<Row>;
  return { atualizar, admin };
}
describe("Pix atualizado no motor de envio e leitura pública", () => {
  it("usa as mesmas regras da janela e não altera o registro original", async () => {
    const m = motor();
    const r = await m.atualizar(titulo);
    expect(r["valor"]).toBe(encargosCobranca(titulo, conta, "2026-12-21").total);
    expect(r["pix_copia_cola"]).toContain("5406360.90");
    expect(r["descricao"]).toContain("multa 7.03, juros 2.34 (20 dias)");
    expect(titulo.valor).toBe(351.53);
    expect(m.admin.rpc).toHaveBeenCalledWith("cobranca_pix_conta", { p_titulo_id: "titulo", p_empresa_id: "empresa" });
  });
  it("recalcula no dia seguinte em vez de reaplicar encargos sobre o valor corrigido", async () => {
    const ontem = await motor().atualizar(titulo);
    const hoje = await motor("2026-12-22").atualizar({ ...titulo, pix_copia_cola: ontem["pix_copia_cola"] });
    expect(hoje["valor"]).toBe(361.02);
  });
  it("preserva Pix dinâmico sem consultar ou reescrever os encargos do banco", async () => {
    const m = motor(), t = { ...titulo, pix_copia_cola: "000201010212" };
    expect(await m.atualizar(t)).toEqual(t);
    expect(m.admin.rpc).not.toHaveBeenCalled();
  });
  it("remove o Pix quando quitado e não consulta taxas", async () => {
    const m = motor();
    expect((await m.atualizar({ ...titulo, status: "pago" }))["pix_copia_cola"]).toBeNull();
    expect(m.admin.rpc).not.toHaveBeenCalled();
  });
  it("falha explicitamente sem taxas autorizadas, sem enviar valor antigo", async () => {
    await expect(motor("2026-12-21", true).atualizar(titulo)).rejects.toThrow("Não foi possível confirmar as taxas");
  });
  it("pagamento parcial mantém paridade com a janela", async () => {
    const t = { ...titulo, valor: 1000, valor_pago: 400 };
    expect((await motor("2026-12-31").atualizar(t))["valor"]).toBe(encargosCobranca(t, conta, "2026-12-31").total);
  });
  it("cancelar o boleto não elimina o saldo; seu Pix dinâmico não pode ser reutilizado", async () => {
    expect((await motor().atualizar({ ...titulo, cobranca_status: "cancelado" }))["valor"]).toBe(360.90);
    expect((await motor().atualizar({ ...titulo, cobranca_status: "cancelado", pix_copia_cola: "000201010212" }))["pix_copia_cola"]).toBeNull();
  });
  it("recusa payload estático com verificação inválida", async () => {
    await expect(motor().atualizar({ ...titulo, pix_copia_cola: titulo.pix_copia_cola.slice(0, -4) + "FFFF" })).rejects.toThrow("verificação inválida");
  });
});