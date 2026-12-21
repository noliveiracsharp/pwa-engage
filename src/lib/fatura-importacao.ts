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
  /** Compra em moeda estrangeira: valor de origem e cotação, como o banco informa. */
  origem?: string;
  /** Mesma compra com várias parcelas nesta fatura: o banco antecipou, então cada linha é uma parcela e nada fica para depois. */
  antecipada?: true;
  /** Crédito que aparece na lista mas que o banco não abateu do total desta fatura. */
  foraDoTotal?: true;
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

/** Marca que identifica, em qualquer lista ou relatório, a compra feita no cartão de crédito. */
export const PREFIXO_CARTAO = "[CC]";
const semPrefixo = (d: string) => d.replace(/^\s*\[cc\]\s*/i, "");

/** Descrição da compra no cartão: sempre começa por [CC], uma única vez. */
export function descricaoCartao(d: string): string {
  const t = limparDescricao(semPrefixo(d));
  return t ? `${PREFIXO_CARTAO} ${t}` : PREFIXO_CARTAO;
}

/** Chave para reconhecer uma compra já lançada na mesma fatura (com ou sem o [CC]). */
export const chaveItem = (descricao: string, valor: number, parcela: number) =>
  `${limparDescricao(semPrefixo(descricao)).toLowerCase()}|${valor.toFixed(2)}|${parcela}`;

export type LancamentoFatura = { parcela_n: number; total: number; descricao: string; vencimento: string; valor: number; pago: boolean; credito: boolean };

/**
 * O que uma linha da fatura lança em Contas a Pagar.
 * Sem `lancarAnteriores`: só a parcela desta fatura e as futuras (meses já fechados ficam intactos).
 * Com `lancarAnteriores`: as parcelas de faturas passadas entram já como pagas.
 */
export function lancamentosDaLinha(i: ItemFaturaLido, texto: string, vencFatura: string, lancarAnteriores: boolean): LancamentoFatura[] {
  const base = descricaoCartao(texto || i.descricao);
  if (!ehCreditoFatura(i) && i.antecipada) {
    const total = Math.max(1, Math.floor(i.de ?? 1) || 1), n = Math.min(total, Math.max(1, Math.floor(i.parcela ?? 1) || 1));
    return [{ parcela_n: n, total, descricao: `${base} (${n}/${total})`, vencimento: vencFatura, valor: i.valor, pago: false, credito: false }];
  }
  if (ehCreditoFatura(i)) {
    return [{ parcela_n: 1, total: 1, descricao: descricaoCartao(`Crédito: ${semPrefixo(base)}`), vencimento: vencFatura, valor: -i.valor, pago: false, credito: true }];
  }
  return parcelasDaLinha(i, vencFatura, lancarAnteriores).map((p) => ({
    parcela_n: p.n, total: p.total, descricao: p.total > 1 ? `${base} (${p.n}/${p.total})` : base,
    vencimento: p.vencimento, valor: p.valor, pago: p.anterior, credito: false,
  }));
}

/** Quantas parcelas desta compra ainda virão nas próximas faturas. */
export function parcelasFuturas(i: ItemFaturaLido): number {
  return i.antecipada ? 0 : Math.max(0, (i.de ?? 1) - (i.parcela ?? 1));
}

/** Quantas parcelas desta compra já passaram em faturas anteriores. */
export function parcelasJaPassadas(i: ItemFaturaLido): number {
  if (i.antecipada) return 0;
  const total = Math.max(1, Math.floor(i.de ?? 1) || 1);
  return Math.min(total, Math.max(1, Math.floor(i.parcela ?? 1) || 1)) - 1;
}

export type ParcelaNaoLancada = { n: number; total: number; vencimento: string; valor: number };

/**
 * Parcelas de uma compra no cartão que já tinham sido pagas antes da importação e por isso não viraram
 * lançamento: aparecem na série só para dar a visão completa. Vale para séries do cartão cuja primeira
 * parcela lançada diz "(3/6)" — recorrências e séries completas devolvem lista vazia.
 */
export function parcelasNaoLancadas(serie: { descricao?: unknown; vencimento?: unknown; valor?: unknown; cartao_id?: unknown }[]): ParcelaNaoLancada[] {
  const ord = [...serie].sort((a, b) => String(a.vencimento ?? "").localeCompare(String(b.vencimento ?? "")));
  const p = ord[0];
  if (!p || !p.cartao_id) return [];
  const m = String(p.descricao ?? "").match(/\((\d+)\/(\d+)\)\s*$/);
  const n = Number(m?.[1]), total = Number(m?.[2]);
  const venc = String(p.vencimento ?? "").slice(0, 10);
  if (!m || !(n > 1) || total < n || total > 120 || !/^\d{4}-\d{2}-\d{2}$/.test(venc)) return [];
  return serieParcelas({ total, inicio: n, valorParcela: Math.abs(Number(p.valor) || 0), incluirAnteriores: true, vencParcela1: vencParcela1De(venc, n) })
    .filter((x) => x.anterior).map((x) => ({ n: x.n, total, vencimento: x.vencimento, valor: x.valor }));
}

/** Posição "n/total" de uma parcela na série, contando as que ficaram em faturas anteriores. */
export function posicaoNaSerie(descricaoPrimeira: unknown, indice: number, lancadas: number): { n: number; total: number } {
  const m = String(descricaoPrimeira ?? "").match(/\((\d+)\/(\d+)\)\s*$/);
  const pulo = m && Number(m[1]) > 1 && Number(m[2]) >= Number(m[1]) ? Number(m[1]) - 1 : 0;
  return { n: indice + 1 + pulo, total: Math.max(lancadas + pulo, pulo ? Number(m![2]) : 0) };
}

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
  const reData = /^\d{1,2} de [a-zç]{3}\.? \d{4} /i, reValor = /^(?:- ?)?(?:\+ ?)?-?R\$ ?[\d.]+,\d{2}$/;
  let ultimo: ItemFaturaLido | null = null;
  for (let n = 0; n < linhas.length; n++) {
    let l = linhas[n] ?? "";
    const c = l.match(/^cart[ãa]o \S*?(\d{4})$/i);
    if (c) { final4 = c[1] ?? null; ultimo = null; continue; }
    // Compra em outra moeda: as linhas seguintes trazem o valor de origem e a cotação.
    const moeda = l.match(/moeda de origem: ?([\d.,]+ ?[A-Z]{3})/i), cot = l.match(/^cota[çc][ãa]o .*?: ?(R\$ ?[\d.,]+)/i);
    if (ultimo && (moeda || cot)) {
      ultimo.origem = moeda ? (moeda[1] ?? "").replace(/\s+/g, " ") : `${ultimo.origem ?? ""} • cotação ${cot![1]}`.replace(/^ • /, "");
      continue;
    }
    if (/^valor em d[óo]lar/i.test(l)) continue;
    // Valor que o PDF deixou na linha de baixo da compra.
    if (reData.test(l) && !re.test(l) && reValor.test(linhas[n + 1] ?? "")) { l = `${l} ${linhas[n + 1]}`; n++; }
    const m = l.match(re) as unknown as string[] | null;
    if (!m) { ultimo = null; continue; }
    const mes = MESES[(m[2] ?? "").toLowerCase()];
    if (!mes) continue;
    const desc = (m[4] ?? "").replace(/\s+-$/, "").trim();
    const p = desc.match(/parcela\s+(\d+)\s+de\s+(\d+)/i);
    const credito = !!m[5] || /^p ?agamento\b|estorno/i.test(desc);
    ultimo = {
      final4, data: `${m[3]}-${mes}-${(m[1] ?? "").padStart(2, "0")}`,
      descricao: desc.replace(/^P AGAMENTO/i, "PAGAMENTO"), valor: brl(m[7]),
      parcela: p ? Number(p[1]) : null, de: p ? Number(p[2]) : null, credito,
    };
    itens.push(ultimo);
  }
  marcarAntecipadas(itens);
  conciliarCreditos(itens, total);
  return { vencimento, total, itens };
}

/**
 * O banco às vezes cobra de uma vez todas as parcelas de uma compra (antecipação, em geral seguida do estorno):
 * a mesma compra aparece com parcelas diferentes na mesma fatura. Cada linha vale só por si — projetar
 * as "futuras" de cada uma criaria dezenas de contas que nunca serão cobradas.
 */
export function marcarAntecipadas(itens: ItemFaturaLido[]): void {
  const grupos = new Map<string, ItemFaturaLido[]>();
  for (const i of itens) {
    if (i.credito || !(i.de && i.de > 1) || !i.parcela) continue;
    const k = [i.final4 ?? "", i.data ?? "", slug(i.descricao), i.de, i.valor.toFixed(2)].join("|");
    grupos.set(k, [...(grupos.get(k) ?? []), i]);
  }
  for (const g of grupos.values()) if (new Set(g.map((i) => i.parcela)).size > 1) g.forEach((i) => { i.antecipada = true; });
}

/**
 * Quando a soma lida não fecha com o total do PDF só por causa de créditos em moeda estrangeira (o banco
 * lista o crédito, mas não o abate nesta fatura), eles ficam fora da conta — e desmarcados na conferência.
 * Em qualquer outro caso nada muda e a diferença continua aparecendo para o usuário.
 */
export function conciliarCreditos(itens: ItemFaturaLido[], total: number | null): void {
  if (total === null || Math.abs(totalLiquidoFatura(itens) - total) < 0.05) return;
  const fora = itens.filter((i) => ehCreditoFatura(i) && i.origem);
  const soma = fora.reduce((s, i) => s + i.valor, 0);
  if (fora.length && Math.abs(totalLiquidoFatura(itens) + soma - total) < 0.05) fora.forEach((i) => { i.foraDoTotal = true; });
}

/** Crédito que abate a fatura (estorno, crédito de compra, IOF estornado) — pagamento da fatura anterior NÃO entra. */
export function ehCreditoFatura(i: ItemFaturaLido): boolean {
  if (!i.credito || !(i.valor > 0)) return false;
  return !/^p ?agamento\b|^pagto/i.test(i.descricao.trim());
}

/** Valor líquido que a fatura cobra: despesas menos créditos (deve bater com o "Total a pagar"). */
export function totalLiquidoFatura(itens: ItemFaturaLido[]): number {
  const v = itens.reduce((s, i) => s + (ehDespesa(i) ? i.valor : ehCreditoFatura(i) && !i.foraDoTotal ? -i.valor : 0), 0);
  return Math.round(v * 100) / 100;
}

const slug = (s: string) => limparDescricao(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");

export type EstornoCasado = { compras: number[]; credito: number; loja: string; valor: number };

/** Sugestão conservadora: todas as parcelas, mesmo cartão/loja, soma exata e um único estorno. Não altera seleção. */
export function identificarEstornosCasados(itens: ItemFaturaLido[]): EstornoCasado[] {
  const loja = (i: ItemFaturaLido) => slug(i.descricao.replace(/^(?:estorno|cr[eé]dito)\s*[:\-]?\s*/i, ""));
  const grupos = new Map<string, number[]>();
  itens.forEach((i, n) => {
    if (!ehDespesa(i) || !i.antecipada || !i.final4 || !i.data || !i.de || !i.parcela) return;
    const k = [i.final4, i.data, loja(i), i.de].join("|");
    grupos.set(k, [...(grupos.get(k) ?? []), n]);
  });
  const candidatos: EstornoCasado[] = [];
  for (const compras of grupos.values()) {
    const primeira = itens[compras[0] ?? -1];
    if (!primeira || compras.length !== primeira.de || new Set(compras.map((n) => itens[n]?.parcela)).size !== primeira.de) continue;
    if (!compras.every((n) => (itens[n]?.parcela ?? 0) >= 1 && (itens[n]?.parcela ?? 0) <= (primeira.de ?? 0))) continue;
    const centavos = compras.reduce((s, n) => s + Math.round((itens[n]?.valor ?? 0) * 100), 0);
    const creditos = itens.flatMap((i, n) => ehCreditoFatura(i) && !i.foraDoTotal && i.final4 === primeira.final4
      && i.data && i.data >= (primeira.data ?? "") && loja(i) === loja(primeira) && Math.round(i.valor * 100) === centavos ? [n] : []);
    if (creditos.length === 1) candidatos.push({ compras, credito: creditos[0]!, loja: limparDescricao(primeira.descricao), valor: centavos / 100 });
  }
  // Um crédito nunca explica duas compras diferentes: casos ambíguos ficam para conferência manual.
  return candidatos.filter((c) => candidatos.filter((outro) => outro.credito === c.credito).length === 1);
}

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
