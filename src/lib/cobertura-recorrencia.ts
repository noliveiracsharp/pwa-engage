import type { Row } from "@/lib/row";
import { num } from "@/lib/orcamentos";

/**
 * Cobertura da Recorrência: a receita mensal recorrente deve pagar sozinha a
 * folha e as despesas ordinárias; produtos e serviços pontuais são caixa extra.
 */
export type GrupoReceita = "recorrente" | "produto" | "pontual";

const r2 = (v: number) => Math.round(v * 100) / 100;
const txt = (...v: unknown[]) => v.map((x) => String(x ?? "")).join(" ").toLowerCase();
const CANCELADOS = new Set(["cancelado", "cancelada", "estornado", "estornada"]);
const ativo = (t: Row) => !CANCELADOS.has(String(t["status"] ?? "").toLowerCase());

/** Classifica um texto (categoria/descrição) e a natureza do item. */
export function grupoReceita(texto: string, natureza = ""): GrupoReceita {
  const t = texto.toLowerCase();
  if (/recorr|mensal|mensalidade|assinatura|locação|locacao|comodato|monitoramento/.test(t)) return "recorrente";
  if (/produto/.test(natureza.toLowerCase()) || /produto|venda de equip|equipamento|mercadoria/.test(t)) return "produto";
  return "pontual";
}

export const ehFolha = (t: Row) => /folha|salári|salario|pró-labore|pro-labore|prolabore|encargo|fgts|inss|férias|ferias|13º|decimo|vale[- ]?(transporte|refei|alimenta)/
  .test(txt(t["categoria"], t["descricao"]));

/** Pagamento ligado a uma venda (não é custo fixo): compra de produto ou terceiro de serviço pontual. */
export function custoVariavel(t: Row): "produto" | "pontual" | null {
  const s = txt(t["categoria"], t["descricao"]);
  if (/servi[cç]os? de terceiros|terceiriz/.test(s)) return "pontual";
  if (t["pedido_id"] || /fornecedor|mercadoria|equipamento|revenda|compra de produto|cmv|estoque|pedido de compra|\bpc-/.test(s)) return "produto";
  return null;
}

const rotulo = (t: Row) => String(t["categoria"] || "Sem categoria").trim();

export interface MesCobertura {
  mes: string;
  recorrente: number;
  planos: Record<string, number>;
  produto: number;
  pontual: number;
  folha: number;
  demais: number;
  /** Abertura da folha e das demais despesas fixas por categoria. */
  folhaCat: Record<string, number>;
  demaisCat: Record<string, number>;
  /** Pagamentos a fornecedores de produtos e terceiros de serviços pontuais (abatem o caixa extra). */
  custoProduto: number;
  custoPontual: number;
  /** Recorrente − (folha + demais). */
  saldoRecorrente: number;
  /** % da folha + demais coberto pela recorrência (null sem custos). */
  cobertura: number | null;
  /** Resultado com o caixa extra (produto + pontual). */
  resultadoTotal: number;
}

/** Cards usam o último mês processado, inclusive quando todo o intervalo é futuro. */
export function referenciaCobertura(meses: MesCobertura[]): MesCobertura | undefined {
  return meses.reduce<MesCobertura | undefined>((ultimo, mes) => !ultimo || mes.mes > ultimo.mes ? mes : ultimo, undefined);
}

/** Valor do título no regime: realizado (pago em) ou previsto (vencimento). */
function valorNoMes(t: Row, regime: "realizado" | "previsto"): { mes: string; valor: number } | null {
  if (regime === "previsto") return { mes: String(t["vencimento"] ?? "").slice(0, 7), valor: num(t["valor"]) };
  const pago = num(t["valor_pago"]) || (String(t["status"]) === "pago" ? num(t["valor"]) : 0);
  if (pago <= 0 || !t["pago_em"]) return null;
  return { mes: String(t["pago_em"]).slice(0, 7), valor: pago };
}

/**
 * Monta a visão mês a mês. `linhas` são os rateios (financeiro_titulos_itens) e
 * `itens` o cadastro de produtos/serviços: com rateio, cada linha é classificada
 * pela categoria/natureza do item; sem rateio, pelo texto do próprio título.
 */
export function coberturaMensal(
  titulos: Row[], linhas: Row[], itens: Row[], meses: string[], regime: "realizado" | "previsto",
): MesCobertura[] {
  const base = new Map(meses.map((m) => [m, {
    mes: m, recorrente: 0, planos: {} as Record<string, number>, produto: 0, pontual: 0, folha: 0, demais: 0,
    folhaCat: {} as Record<string, number>, demaisCat: {} as Record<string, number>, custoProduto: 0, custoPontual: 0,
  }]));
  const itemPorId = new Map(itens.map((i) => [String(i["id"]), i]));
  const linhasPorTitulo = new Map<string, Row[]>();
  for (const l of linhas) {
    const k = String(l["titulo_id"] ?? "");
    const arr = linhasPorTitulo.get(k) ?? [];
    arr.push(l);
    linhasPorTitulo.set(k, arr);
  }
  for (const t of titulos) {
    if (!ativo(t)) continue;
    const v = valorNoMes(t, regime);
    const m = v ? base.get(v.mes) : undefined;
    if (!v || !m || v.valor <= 0) continue;
    if (t["tipo"] === "pagar") {
      const cv = custoVariavel(t);
      if (cv === "produto") m.custoProduto += v.valor;
      else if (cv === "pontual") m.custoPontual += v.valor;
      else if (ehFolha(t)) { m.folha += v.valor; m.folhaCat[rotulo(t)] = (m.folhaCat[rotulo(t)] ?? 0) + v.valor; }
      else { m.demais += v.valor; m.demaisCat[rotulo(t)] = (m.demaisCat[rotulo(t)] ?? 0) + v.valor; }
      continue;
    }
    if (t["tipo"] !== "receber") continue;
    const ls = linhasPorTitulo.get(String(t["id"])) ?? [];
    const totalLinhas = ls.reduce((s, l) => s + num(l["valor"]), 0);
    const partes = totalLinhas > 0
      ? ls.map((l) => {
        const it = itemPorId.get(String(l["item_id"] ?? ""));
        const nome = String(it?.["descricao"] || l["descricao"] || t["descricao"] || "Sem identificação").trim();
        return { grupo: grupoReceita(txt(it?.["categoria"], nome, t["categoria"]), String(it?.["tipo"] ?? "")), nome, valor: v.valor * num(l["valor"]) / totalLinhas };
      })
      : [{ grupo: grupoReceita(txt(t["categoria"], t["descricao"])), nome: String(t["categoria"] || t["descricao"] || "Sem identificação").trim(), valor: v.valor }];
    for (const p of partes) {
      m[p.grupo] += p.valor;
      if (p.grupo === "recorrente") m.planos[p.nome] = (m.planos[p.nome] ?? 0) + p.valor;
    }
  }
  return [...base.values()].map((x) => {
    const custos = x.folha + x.demais;
    const arred = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, val]) => [k, r2(val)]));
    return {
      mes: x.mes, planos: arred(x.planos), folhaCat: arred(x.folhaCat), demaisCat: arred(x.demaisCat),
      custoProduto: r2(x.custoProduto), custoPontual: r2(x.custoPontual),
      recorrente: r2(x.recorrente), produto: r2(x.produto), pontual: r2(x.pontual),
      folha: r2(x.folha), demais: r2(x.demais),
      saldoRecorrente: r2(x.recorrente - custos),
      cobertura: custos > 0 ? r2((x.recorrente / custos) * 100) : null,
      resultadoTotal: r2(x.recorrente + x.produto + x.pontual - custos - x.custoProduto - x.custoPontual),
    };
  });
}

/** Farol do índice: verde ≥ 100%, amarelo 90–99,99%, vermelho < 90%. */
export function farolCobertura(pct: number | null): "verde" | "amarelo" | "vermelho" | "neutro" {
  if (pct == null) return "neutro";
  if (pct >= 100) return "verde";
  if (pct >= 90) return "amarelo";
  return "vermelho";
}

/**
 * Quanto pode ser assumido em novos custos fixos mensais (salário + encargos)
 * mantendo a recorrência acima dos custos com a margem de segurança informada.
 * Usa a média dos meses informados para não decidir por um mês atípico.
 */
export function margemContratacao(meses: MesCobertura[], seguranca = 10): number {
  const validos = meses.filter((m) => m.recorrente > 0 || m.folha + m.demais > 0);
  if (!validos.length) return 0;
  const rec = validos.reduce((s, m) => s + m.recorrente, 0) / validos.length;
  const custos = validos.reduce((s, m) => s + m.folha + m.demais, 0) / validos.length;
  return r2(Math.max(0, rec / (1 + seguranca / 100) - custos));
}
