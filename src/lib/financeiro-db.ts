import { consultaPorProcedure } from "@/lib/consulta-rpc";
import { textoDetalhe } from "@/lib/orcamentos";
import { supabase } from "@/integrations/supabase/client";
import { lerTabela } from "@/lib/procedures-lista";
import type { NovoTitulo, OrigemTitulo } from "@/lib/financeiro";
import type { Row } from "@/lib/row";
import type { ParcelaEsperada, PlanoAjusteOferta } from "@/lib/oferta-titulo-sync";
import { linhasDoTitulo, valoresFiscaisDoTitulo, type FonteRateio } from "@/lib/rateio";

/** Quantos títulos uma origem já gerou (evita duplicar). */
export async function contarTitulosDaOrigem(origemIds: string[], tipos: OrigemTitulo[]) {
  const { count, error } = await consultaPorProcedure(supabase, "financeiro_titulos", () => supabase
    .from("financeiro_titulos"))
    .select("id", { count: "exact", head: true })
    .in("origem_id", origemIds)
    .in("origem_tipo", tipos);
  if (error) throw error;
  return count ?? 0;
}

/** Remove os títulos ainda em aberto de uma origem (usado em "regerar"). */
export async function apagarAbertosDaOrigem(origemIds: string[], tipos: OrigemTitulo[]) {
  const { error } = await supabase
    .from("financeiro_titulos")
    .delete()
    .in("origem_id", origemIds)
    .in("origem_tipo", tipos)
    .eq("status", "aberto");
  if (error) throw error;
}

export async function inserirTitulos(empresaId: string, titulos: NovoTitulo[], rateio?: { fontes: FonteRateio[]; clienteId?: string | null }) {
  if (!titulos.length) return 0;
  const base = titulos.map((t) => ({ ...t, empresa_id: empresaId, status: "aberto" }));
  // Títulos da Oferta já nascem com os valores de NF-e (produtos) e NFS-e (serviços) preenchidos.
  let linhas: Record<string, unknown>[] = base.map((t, i) => {
    const f = rateio?.fontes.length ? valoresFiscaisDoTitulo(titulos[i]!, rateio.fontes, rateio.clienteId ?? null) : null;
    return f ? { ...t, ...f } : t;
  });
  let { data, error } = await supabase.from("financeiro_titulos").insert(linhas as never).select("id");
  if (error && /nfe_valor|nfse_valor/.test(error.message)) {
    linhas = base;
    ({ data, error } = await supabase.from("financeiro_titulos").insert(linhas as never).select("id"));
  }
  if (error && /cliente_atendido_id/.test(error.message)) {
    // Script do faturamento misto ainda não rodado: grava sem o cliente atendido.
    ({ data, error } = await supabase
      .from("financeiro_titulos")
      .insert(linhas.map(({ cliente_atendido_id: _c, ...r }) => r) as never).select("id"));
  }
  if (error) throw error;
  if (rateio?.fontes.length && data?.length === titulos.length) await gravarRateio(empresaId, titulos, data as { id: string }[], rateio);
  return titulos.length;
}

/** Linhas por item/centro de custo de cada título recém-criado. Sem o script do rateio, apenas ignora. */
async function gravarRateio(empresaId: string, titulos: NovoTitulo[], ids: { id: string }[], rateio: { fontes: FonteRateio[]; clienteId?: string | null }) {
  const lote = titulos.flatMap((t, i) => linhasDoTitulo(t, rateio.fontes, rateio.clienteId ?? null)
    .map((l) => ({ ...l, empresa_id: empresaId, titulo_id: ids[i]!.id })));
  if (!lote.length) return;
  const { error } = await supabase.from("financeiro_titulos_itens" as never).insert(lote as never);
  if (error && !/financeiro_titulos_itens|schema cache|does not exist/i.test(error.message)) throw error;
}

/** Centro de custo e conta gerencial de cada produto/serviço. */
async function classificacaoDosItens(ids: string[]) {
  const m = new Map<string, { centro: string | null; conta: string | null; nome: string }>();
  const unicos = [...new Set(ids.filter(Boolean))];
  if (!unicos.length) return m;
  const { data, error } = await lerTabela("itens", (q) => q.in("id", unicos));
  if (error) throw error;
  for (const r of (data ?? []) as Row[]) m.set(String(r["id"]), {
    centro: (r["centro_custo_id"] as string) || null, conta: (r["plano_contas_id"] as string) || null,
    nome: String(r["descricao"] ?? r["nome"] ?? ""),
  });
  return m;
}

/** Fontes de rateio dos itens gravados de uma Oferta (herdam o centro de custo do produto/serviço). */
export async function fontesDaOferta(itens: Row[]): Promise<FonteRateio[]> {
  const cls = await classificacaoDosItens(itens.map((i) => String(i["item_id"] ?? "")));
  return itens.map((i) => {
    const c = cls.get(String(i["item_id"] ?? ""));
    return {
      item_id: (i["item_id"] as string) || null, descricao: textoDetalhe(i["detalhe"]) || c?.nome || "Item",
      quantidade: Number(i["quantidade"] ?? 1) || 1, peso: Number(i["total_linha"] ?? 0) || 0,
      centro_custo_id: (i["centro_custo_id"] as string) || c?.centro || null, plano_contas_id: c?.conta ?? null,
      recorrente: String(i["natureza"] ?? "") === "recorrente", produto: String(i["natureza"] ?? "") === "produto", pagador: (i["faturar_para_id"] as string) || null,
      origem_tipo: "oferta_item" as const, origem_id: (i["id"] as string) || null,
    };
  });
}

/** Fontes de rateio dos itens de um pedido de compra. */
export async function fontesDoPedido(pedidoId: string): Promise<FonteRateio[]> {
  const { data, error } = await lerTabela("pedidos_compra_itens", (q) => q.eq("pedido_id", pedidoId));
  if (error) throw error;
  const itens = (data ?? []) as Row[];
  const cls = await classificacaoDosItens(itens.map((i) => String(i["item_id"] ?? "")));
  return itens.map((i) => {
    const c = cls.get(String(i["item_id"] ?? ""));
    return {
      item_id: (i["item_id"] as string) || null, descricao: c?.nome || "Item", quantidade: Number(i["quantidade"] ?? 1) || 1,
      peso: Number(i["total"] ?? 0) || 0, centro_custo_id: c?.centro ?? null, plano_contas_id: c?.conta ?? null,
      origem_tipo: "pedido_item" as const, origem_id: (i["id"] as string) || null,
    };
  });
}

/** Itens gravados de uma Oferta (natureza, total e pagador de cada um). */
export async function itensDaOferta(orcamentoId: string) {
  const { data, error } = await lerTabela("orcamento_itens", (q) => q.eq("orcamento_id", orcamentoId));
  if (error) throw error;
  return (data ?? []) as Row[];
}

export const erroFinanceiro = (e: unknown) => {
  const m = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? "");
  return m.includes("financeiro_titulos") ? "Rode o script atendeai-financeiro.sql no banco." : m || "Falha no financeiro.";
};

/**
 * Aplica o plano de ajuste das parcelas pela Oferta (planoAjusteOferta):
 * muda o valor só de parcelas ainda em aberto, refaz os itens delas pelo rateio da Oferta
 * (mantendo centro de custo e conta já escolhidos por item) e lança o complemento das recebidas.
 * Pode ser repetido: o plano seguinte já desconta o que foi feito.
 */
export async function aplicarAjusteOferta(a: {
  empresaId: string; ofertaId: string; numero: string; clienteId: string | null; itens: Row[];
  plano: PlanoAjusteOferta; complemento: { lancar: boolean; vencimento: string };
}) {
  const fontes = await fontesDaOferta(a.itens);
  const ids = a.plano.ajustes.map((x) => x.id);
  // Classificação que o usuário já deu a cada item da parcela (por item da Oferta).
  const classe = new Map<string, { centro: string | null; conta: string | null }>();
  let temItens = true;
  if (ids.length) {
    const { data, error } = await lerTabela("financeiro_titulos_itens", (q) => q.in("titulo_id", ids));
    if (error) temItens = false; // script do rateio ainda não rodado: só os valores mudam
    for (const r of (data ?? []) as Row[]) if (r["origem_id"]) classe.set(`${String(r["titulo_id"])}|${String(r["origem_id"])}`,
      { centro: (r["centro_custo_id"] as string) || null, conta: (r["plano_contas_id"] as string) || null });
  }
  const titulo = (e: ParcelaEsperada, valor: number, vencimento: string): NovoTitulo => ({ tipo: "receber", descricao: e.descricao, categoria: e.categoria,
    vencimento, valor, parceiro_id: e.parceiro_id, origem_tipo: "oferta", origem_id: a.ofertaId, parcela_n: e.parcela_n,
    ...(e.cliente_atendido_id ? { cliente_atendido_id: e.cliente_atendido_id } : {}) });
  const gravarItens = async (tituloId: string, t: NovoTitulo, substituir: boolean) => {
    if (!temItens) return;
    const linhas = linhasDoTitulo(t, fontes, a.clienteId).map((l) => {
      const c = classe.get(`${tituloId}|${String(l.origem_id)}`);
      return { ...l, centro_custo_id: c?.centro ?? l.centro_custo_id, plano_contas_id: c?.conta ?? l.plano_contas_id, empresa_id: a.empresaId, titulo_id: tituloId };
    });
    if (!linhas.length) return;
    if (substituir) {
      const del = await supabase.from("financeiro_titulos_itens" as never).delete().eq("titulo_id", tituloId);
      if (del.error) throw del.error;
    }
    const { error } = await supabase.from("financeiro_titulos_itens" as never).insert(linhas as never);
    if (error && !/financeiro_titulos_itens|schema cache|does not exist/i.test(error.message)) throw error;
  };
  let ajustadas = 0;
  for (const x of a.plano.ajustes) {
    // Só muda parcela que continua em aberto: se foi baixada nesse meio-tempo, fica como está.
    const { data, error } = await supabase.from("financeiro_titulos").update({ valor: x.para } as never)
      .eq("id", x.id).eq("status", "aberto").select("id");
    if (error) throw error;
    if (!data?.length) continue;
    await gravarItens(x.id, titulo(x.esperada, x.para, x.vencimento), true);
    ajustadas++;
  }
  let complementos = 0;
  if (a.complemento.lancar) for (const c of a.plano.complementos) {
    const t: NovoTitulo = { tipo: "receber", descricao: `Oferta ${a.numero} — Complemento das parcelas já recebidas`, categoria: "Implantação / Venda",
      vencimento: a.complemento.vencimento, valor: c.valor, parceiro_id: c.parceiro_id, origem_tipo: "oferta", origem_id: a.ofertaId, parcela_n: 0,
      ...(c.cliente_atendido_id ? { cliente_atendido_id: c.cliente_atendido_id } : {}) };
    // A nota da venda é integral e sai na 1ª parcela: o complemento nunca emite outra.
    const linha = { ...t, empresa_id: a.empresaId, status: "aberto", nao_emitir_nf: true };
    let { data, error } = await supabase.from("financeiro_titulos").insert(linha as never).select("id");
    if (error && /nao_emitir_nf|cliente_atendido_id/.test(error.message)) {
      const { nao_emitir_nf: _n, cliente_atendido_id: _c, ...resto } = linha as Record<string, unknown>;
      ({ data, error } = await supabase.from("financeiro_titulos").insert(resto as never).select("id"));
    }
    if (error) throw error;
    const novo = (data as { id: string }[] | null)?.[0]?.id;
    if (novo) await gravarItens(novo, t, false);
    complementos++;
  }
  return { ajustadas, complementos };
}
