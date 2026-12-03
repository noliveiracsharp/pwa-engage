import { serieParcelas, vencParcela1De, type ParcelaSerie } from "./financeiro";

/** Linha lida do PDF da fatura. */
export type ItemFaturaLido = {
  final4: string | null;
  data: string | null;
  descricao: string;
  valor: number;
  parcela: number | null;
  de: number | null;
  credito: boolean;
};

/** Descrição limpa: tira "(Parcela 02 de 10)" e espaços repetidos. */
export function limparDescricao(d: string): string {
  return d.replace(/\(?\s*parcela\s+\d+\s+de\s+\d+\s*\)?/i, "").replace(/\s+/g, " ").trim();
}

/** Lança só o que é despesa: pagamentos/estornos (créditos) e valores zerados ficam de fora. */
export function ehDespesa(i: ItemFaturaLido): boolean {
  if (i.credito || !(i.valor > 0)) return false;
  return !/^pagamento\b|pagto|estorno/i.test(i.descricao.trim());
}

/**
 * Parcelas de uma linha da fatura: a parcela atual cai SEMPRE no vencimento da fatura importada;
 * as anteriores voltam mês a mês (marcadas `anterior`) e as seguintes avançam.
 */
export function parcelasDaLinha(i: ItemFaturaLido, vencFatura: string, incluirAnteriores: boolean): ParcelaSerie[] {
  const total = Math.max(1, Math.floor(i.de ?? 1) || 1);
  const atual = Math.min(total, Math.max(1, Math.floor(i.parcela ?? 1) || 1));
  return serieParcelas({ total, inicio: atual, valorParcela: i.valor, incluirAnteriores, vencParcela1: vencParcela1De(vencFatura, atual) });
}

/** Chave para reconhecer uma compra já lançada na mesma fatura. */
export const chaveItem = (descricao: string, valor: number, parcela: number) =>
  `${limparDescricao(descricao).toLowerCase()}|${valor.toFixed(2)}|${parcela}`;

const MESES: Record<string, string> = { jan: "01", fev: "02", mar: "03", abr: "04", mai: "05", jun: "06", jul: "07", ago: "08", set: "09", out: "10", nov: "11", dez: "12" };
const brl = (s: string | undefined) => !s ? 0 : Number(s.replace(/\./g, "").replace(",", "."));

/** Lê o texto (linha a linha) de uma fatura de cartão — sem IA. */
export function lerTextoFatura(texto: string): { vencimento: string | null; total: number | null; itens: ItemFaturaLido[] } {
  const linhas = texto.split(/\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  let vencimento: string | null = null;
  let total: number | null = null;
  const v = texto.match(/vencimento[^\d]{0,40}(\d{2})\/(\d{2})\/(\d{4})/i) ?? texto.match(/\d{4}\*{2,}\d{4} (\d{2})\/(\d{2})\/(\d{4})/);
  if (v) vencimento = `${v[3]}-${v[2]}-${v[1]}`;
  const t = texto.match(/fatura atual[^\d]{0,30}R\$ ?([\d.]+,\d{2})/i) ?? texto.match(/despesas do m[êe]s[^\d]{0,30}R\$ ?([\d.]+,\d{2})/i);
  if (t) total = brl(t[1]);
  let final4: string | null = null;
  const itens: ItemFaturaLido[] = [];
  const re = /^(\d{1,2}) de ([a-zç]{3})\.? (\d{4}) (.+?)(?: -)? (\+ ?)?(-)?R\$ ?([\d.]+,\d{2})$/i;
  for (const l of linhas) {
    const c = l.match(/^cart[ãa]o \S*?(\d{4})$/i);
    if (c) { final4 = c[1] ?? null; continue; }
    const m = l.match(re) as unknown as string[] | null;
    if (!m) continue;
    const mes = MESES[(m[2] ?? "").toLowerCase()];
    if (!mes) continue;
    const desc = (m[4] ?? "").replace(/\s+-$/, "").trim();
    const p = desc.match(/parcela\s+(\d+)\s+de\s+(\d+)/i);
    const credito = !!m[5] || /^p ?agamento\b|estorno/i.test(desc);
    itens.push({
      final4, data: `${m[3]}-${mes}-${(m[1] ?? "").padStart(2, "0")}`,
      descricao: desc.replace(/^P AGAMENTO/i, "PAGAMENTO"), valor: brl(m[7]),
      parcela: p ? Number(p[1]) : null, de: p ? Number(p[2]) : null, credito,
    });
  }
  return { vencimento, total, itens };
}

/** Crédito que abate a fatura (estorno, crédito de compra, IOF estornado) — pagamento da fatura anterior NÃO entra. */
export function ehCreditoFatura(i: ItemFaturaLido): boolean {
  if (!i.credito || !(i.valor > 0)) return false;
  return !/^p ?agamento\b|^pagto/i.test(i.descricao.trim());
}

/** Valor líquido que a fatura cobra: despesas menos créditos (deve bater com o "Total a pagar"). */
export function totalLiquidoFatura(itens: ItemFaturaLido[]): number {
  const v = itens.reduce((s, i) => s + (ehDespesa(i) ? i.valor : ehCreditoFatura(i) ? -i.valor : 0), 0);
  return Math.round(v * 100) / 100;
}

const slug = (s: string) => limparDescricao(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");

/**
 * Chave única e determinística de cada parcela importada: grupo do cartão + data da compra + estabelecimento
 * + total de parcelas + valor + ocorrência (linhas idênticas na mesma fatura) + número da parcela.
 * A mesma compra lida em faturas de meses diferentes gera as mesmas chaves, então nunca duplica.
 */
export function chavesImportacao(grupo: string, itens: ItemFaturaLido[]): string[] {
  const vistos = new Map<string, number>();
  return itens.map((i) => {
    const base = [grupo, i.data ?? "", slug(i.descricao), i.de ?? 1, i.parcela ?? 1, i.credito ? "c" : "d", i.valor.toFixed(2)].join("|");
    const k = (vistos.get(base) ?? 0) + 1; vistos.set(base, k);
    return [grupo, i.data ?? "", slug(i.descricao), i.de ?? 1, i.credito ? "c" : "d", i.valor.toFixed(2), k].join("|");
  });
}

/** Chave da parcela n de uma linha (a partir da chave da série). */
export const chaveParcela = (chaveSerie: string, n: number) => `${chaveSerie}|p${n}`;
