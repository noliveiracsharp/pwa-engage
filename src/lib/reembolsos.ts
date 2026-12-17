import type { Row } from "@/lib/row";

export type Modalidade = "reembolso" | "cartao";
export type StatusDespesa = "pendente" | "aprovado" | "reprovado";

export const CATEGORIAS_DESPESA: Record<string, string> = {
  alimentacao: "Alimentação",
  combustivel: "Combustível",
  pedagio: "Pedágio",
  estacionamento: "Estacionamento",
  hospedagem: "Hospedagem",
  transporte: "Transporte / App",
  material: "Material",
  outros: "Outros",
};

export const STATUS_DESPESA: Record<StatusDespesa, { label: string; badge: string }> = {
  pendente: { label: "Pendente", badge: "bg-warning text-warning-foreground" },
  aprovado: { label: "Aprovado", badge: "bg-success text-success-foreground" },
  reprovado: { label: "Reprovado", badge: "bg-destructive text-destructive-foreground" },
};

const n = (v: unknown) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Gasto do cartão no mês (AAAA-MM), ignorando despesas reprovadas. */
export function usoCartaoMes(lancamentos: Row[], cartaoId: string, mes: string): number {
  return r2(
    lancamentos
      .flatMap((l) => itensReembolso(l).length ? itensReembolso(l).map((i) => ({ ...i, status: l["status"] })) : [l])
      .filter((l) => l["modalidade"] === "cartao" && String(l["cartao_id"] ?? "") === cartaoId)
      .filter((l) => l["status"] !== "reprovado" && String(l["data"] ?? "").slice(0, 7) === mes)
      .reduce((s, l) => s + n(l["valor"]), 0),
  );
}

/** Limite disponível do cartão no mês; nunca negativo. */
export function disponivelCartao(limite: unknown, usado: number): number {
  return r2(Math.max(0, n(limite) - usado));
}

/** Totais por situação para os cards da tela. */
export function resumoDespesas(lancamentos: Row[]) {
  const out = { pendente: 0, aprovado: 0, reprovado: 0, reembolsar: 0 };
  for (const l of lancamentos) {
    const s = String(l["status"] ?? "pendente") as StatusDespesa;
    const v = n(l["valor"]);
    if (s in out) out[s] = r2(out[s] + v);
    if (s !== "reprovado" && l["modalidade"] === "reembolso" && !l["titulo_id"]) out.reembolsar = r2(out.reembolsar + valorAReembolsar(l));
  }
  return out;
}

const isoLocal = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Lê "10, 25" (ou array) em dias válidos 1-31, ordenados e sem repetição. */
export function diasPagamento(v: unknown): number[] {
  const arr = Array.isArray(v) ? v : String(v ?? "").split(/[^\d]+/);
  return [...new Set(arr.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 31))].sort((a, b) => a - b);
}

/**
 * Próxima data de pagamento de reembolso conforme a política da empresa.
 * A despesa precisa ser lançada pelo menos `corte` dias antes do dia de pagamento;
 * sábado/domingo passam para a segunda-feira. Sem dias configurados, retorna a própria base.
 */
export function proximaDataPagamento(baseISO: string, dias: number[], corte = 0): string {
  const [y, m, d] = baseISO.slice(0, 10).split("-").map(Number);
  const base = new Date(y!, m! - 1, d!);
  if (!dias.length) return isoLocal(base);
  const limite = new Date(base); limite.setDate(limite.getDate() + Math.max(0, corte));
  for (let i = 0; i < 24; i++) {
    const ano = base.getFullYear(), mes = base.getMonth() + i;
    const ultimo = new Date(ano, mes + 1, 0).getDate();
    for (const dia of dias) {
      const alvo = new Date(ano, mes, Math.min(dia, ultimo));
      if (alvo < limite) continue;
      while (alvo.getDay() === 0 || alvo.getDay() === 6) alvo.setDate(alvo.getDate() + 1);
      return isoLocal(alvo);
    }
  }
  return isoLocal(base);
}

/**
 * Divide um reembolso parcelado (compra no cartão pessoal) em parcelas mensais.
 * Centavos de arredondamento ficam na última parcela; meses curtos usam o último dia;
 * sábado/domingo passam para a segunda-feira.
 */
export function parcelasReembolso(valor: number, parcelas: number, primeiroVencISO: string) {
  const qtd = Math.min(24, Math.max(1, Math.round(n(parcelas))));
  const total = r2(n(valor));
  const base = r2(Math.floor((total / qtd) * 100) / 100);
  const [y, m, d] = primeiroVencISO.slice(0, 10).split("-").map(Number);
  return Array.from({ length: qtd }, (_, i) => {
    const ultimo = new Date(y!, m! - 1 + i + 1, 0).getDate();
    const alvo = new Date(y!, m! - 1 + i, Math.min(d!, ultimo));
    if (i > 0) while (alvo.getDay() === 0 || alvo.getDay() === 6) alvo.setDate(alvo.getDate() + 1);
    return { n: i + 1, total: qtd, vencimento: isoLocal(alvo), valor: i === qtd - 1 ? r2(total - base * (qtd - 1)) : base };
  });
}

/** Fornecedor cadastrado cujo CPF/CNPJ é igual ao lido no comprovante. */
export function fornecedorPorDocumento(fornecedores: Row[], doc: string | null | undefined): string {
  const alvo = String(doc ?? "").replace(/\D/g, "");
  if (alvo.length < 11) return "";
  const f = fornecedores.find((p) => String(p["documento"] ?? p["cnpj_cpf"] ?? "").replace(/\D/g, "") === alvo);
  return f ? String(f["id"] ?? "") : "";
}

/** Categoria das linhas de quilometragem (sem comprovante; valor = km × R$/km). */
export const CATEGORIA_KM = "km";
CATEGORIAS_DESPESA[CATEGORIA_KM] = "Quilometragem (KM)";

/** Km rodados: KM final − KM inicial (modo trecho) ou o total digitado; nunca negativo. */
export function kmPercorrido(modo: "trecho" | "total", inicial: unknown, final: unknown, total: unknown): number {
  const km = modo === "trecho" ? n(final) - n(inicial) : n(total);
  return Math.max(0, Math.round(km * 10) / 10);
}

/** Valor do deslocamento: km × valor por km, em centavos. */
export function valorDeslocamento(km: number, valorKm: unknown): number {
  return r2(Math.max(0, km) * Math.max(0, n(valorKm)));
}

/** Itens de uma prestação de contas; despesas legadas continuam sem itens. */
export function itensReembolso(registro: Row | null | undefined): Row[] {
  const v = registro?.["itens"];
  return Array.isArray(v) ? v.filter((i): i is Row => !!i && typeof i === "object" && !Array.isArray(i)) : [];
}

export function totalReembolso(itens: Row[]): number {
  return r2(itens.reduce((s, i) => s + n(i["valor"]), 0));
}

/** Cartão corporativo não é devolvido ao colaborador, mesmo numa prestação mista. */
export function valorAReembolsar(registro: Row): number {
  const itens = itensReembolso(registro);
  return itens.length ? totalReembolso(itens.filter((i) => i["modalidade"] !== "cartao"))
    : registro["modalidade"] === "cartao" ? 0 : r2(n(registro["valor"]));
}

export type SituacaoPagamento = "previsto" | "aberto" | "atrasado" | "parcial" | "pago";
/** Uma parcela do que o colaborador recebe: do Contas a Pagar quando aprovado, estimada enquanto pendente. */
export type ParcelaPagamento = { n: number; total: number; vencimento: string; valor: number; situacao: SituacaoPagamento; pagoEm: string; favorecido: string };

const dia = (v: unknown) => String(v ?? "").slice(0, 10);

/** Contas a pagar de reembolso agrupadas pelo reembolso de origem, sem as canceladas, em ordem de parcela. */
export function titulosPorReembolso(titulos: Row[]): Map<string, Row[]> {
  const out = new Map<string, Row[]>();
  for (const t of titulos) {
    const id = String(t["origem_id"] ?? "");
    if (!id || String(t["status"] ?? "aberto") === "cancelado") continue;
    out.set(id, [...(out.get(id) ?? []), t]);
  }
  for (const lista of out.values()) lista.sort((a, b) => n(a["parcela_n"]) - n(b["parcela_n"]) || dia(a["vencimento"]).localeCompare(dia(b["vencimento"])));
  return out;
}

/**
 * Quando o reembolso é pago. Aprovado: as datas reais do Contas a Pagar. Pendente: previsão pela
 * política da empresa (a mesma sugerida ao aprovador). Reprovado, cartão corporativo ou sem data: vazio.
 */
export function pagamentosReembolso(registro: Row, titulos: Row[], politica: { dias: number[]; corte: number }, hoje: string): ParcelaPagamento[] {
  const status = String(registro["status"] ?? "pendente");
  if (status === "reprovado") return [];
  if (titulos.length) {
    return titulos.map((t, i) => {
      const venc = dia(t["vencimento"]);
      const st = String(t["status"] ?? "aberto");
      const situacao: SituacaoPagamento = st === "pago" ? "pago" : n(t["valor_pago"]) > 0 ? "parcial" : venc && venc < hoje ? "atrasado" : "aberto";
      return { n: Math.round(n(t["parcela_n"])) || i + 1, total: titulos.length, vencimento: venc, valor: r2(n(t["valor"])), situacao, pagoEm: dia(t["pago_em"]), favorecido: String(t["favorecido"] ?? "") };
    });
  }
  const valor = valorAReembolsar(registro);
  if (status !== "pendente" || valor <= 0 || !politica.dias.length) return [];
  return parcelasReembolso(valor, n(registro["parcelas"]) || 1, proximaDataPagamento(hoje, politica.dias, politica.corte))
    .map((p) => ({ ...p, situacao: "previsto" as const, pagoEm: "", favorecido: "" }));
}

/** Parcelas com vencimento no mês AAAA-MM. */
export function parcelasDoMes(parcelas: ParcelaPagamento[], mes: string): ParcelaPagamento[] {
  return parcelas.filter((p) => p.vencimento.slice(0, 7) === mes);
}

/** Parcela em destaque na lista: a próxima ainda não paga; tudo pago, a última. */
export function proximaParcela(parcelas: ParcelaPagamento[]): ParcelaPagamento | undefined {
  return parcelas.find((p) => p.situacao !== "pago") ?? parcelas[parcelas.length - 1];
}

/** Filtro de mês: pela data da despesa (padrão) ou pelo mês em que alguma parcela é paga. Mês vazio mostra tudo. */
export function reembolsoNoMes(registro: Row, parcelas: ParcelaPagamento[], mes: string, base: "despesa" | "pagamento"): boolean {
  if (!mes) return true;
  return base === "pagamento" ? parcelasDoMes(parcelas, mes).length > 0 : dia(registro["data"]).slice(0, 7) === mes;
}
