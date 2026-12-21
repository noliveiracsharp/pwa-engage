import type { Row } from "./row";
import { num } from "./orcamentos";

const centavos = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
export const hojeCobranca = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const dia = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T00:00:00Z`) : NaN;

/** Encargos simples sobre o saldo aberto: multa única e juros mensais / 30 por dia. Não altera o título. */
export function encargosCobranca(titulo: Row, conta: Row | undefined, hoje: string) {
  const encerrado = ["pago", "cancelado"].includes(String(titulo["status"])) || titulo["cobranca_status"] === "pago";
  const saldo = encerrado ? 0 : centavos(Math.max(0, num(titulo["valor"]) - num(titulo["valor_pago"])));
  const diferenca = dia(hoje) - dia(String(titulo["vencimento"] ?? "").slice(0, 10));
  const dias = saldo > 0 && Number.isFinite(diferenca) ? Math.max(0, Math.floor(diferenca / 86400000)) : 0;
  const multa = dias ? centavos(saldo * Math.max(0, num(conta?.["multa_percentual"])) / 100) : 0;
  const juros = dias ? centavos(saldo * Math.max(0, num(conta?.["juros_mensal_percentual"])) / 100 * dias / 30) : 0;
  return { saldo, dias, multa, juros, total: centavos(saldo + multa + juros) };
}

export function statusCobrancaAtual(status: string, titulo: Row, hoje: string) {
  if (titulo["status"] === "pago") return "pago";
  if (["pago", "cancelado", "baixado"].includes(status)) return status;
  // Um título vencido sem emissão não pode ganhar ações de um boleto já registrado.
  return status && encargosCobranca({ ...titulo, cobranca_status: status }, undefined, hoje).dias > 0 ? "vencido" : status;
}

/** Pix dinâmico pertence ao banco: jamais editar o valor ou substituir seu payload por Pix estático. */
export function pixDinamico(payload: string) {
  let i = 0;
  while (i + 4 <= payload.length) {
    const id = payload.slice(i, i + 2), tamanho = Number(payload.slice(i + 2, i + 4));
    if (!Number.isFinite(tamanho) || tamanho < 0) return false;
    const valor = payload.slice(i + 4, i + 4 + tamanho);
    if (id === "01") return valor === "12";
    i += 4 + tamanho;
  }
  return false;
}