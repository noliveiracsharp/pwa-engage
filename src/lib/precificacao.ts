/** Regras puras de precificação e controladoria. */
const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

export type HoraTecnica = {
  salario: number;
  encargosPct: number; // encargos trabalhistas sobre o salário
  beneficios: number; // R$/mês
  horasMes: number; // jornada contratada
  eficienciaPct: number; // % do tempo realmente faturável
};

/** Custo de uma hora faturável: (salário + encargos + benefícios) ÷ (horas × eficiência). */
export function custoHoraTecnica(h: HoraTecnica): number | null {
  const horas = h.horasMes * (h.eficienciaPct / 100);
  if (!(horas > 0) || !(h.salario > 0)) return null;
  const mensal = h.salario * (1 + h.encargosPct / 100) + h.beneficios;
  return r2(mensal / horas);
}

/** Custo do serviço = horas estimadas × custo/hora + deslocamento/insumos. */
export function custoServico(horas: number, custoHora: number, extras: number): number {
  return r2(Math.max(0, horas) * Math.max(0, custoHora) + Math.max(0, extras));
}

/**
 * Ponto de equilíbrio: despesas fixas ÷ margem de contribuição %.
 * Margem de contribuição = receita líquida − custos variáveis.
 */
export function pontoEquilibrio(receitaLiquida: number, custosVariaveis: number, despesasFixas: number) {
  const mc = r2(receitaLiquida - custosVariaveis);
  const mcPct = receitaLiquida > 0 ? r2((mc / receitaLiquida) * 100) : 0;
  const pe = mcPct > 0 ? r2(despesasFixas / (mcPct / 100)) : null;
  return { mc, mcPct, pe };
}

/** Tudo o que entra no preço de um serviço, além da hora técnica. */
export type EntradaPrecoServico = HoraTecnica & {
  /** Estrutura da empresa por mês (aluguel, administrativo, sistemas…), sem a folha de quem executa. */
  custosFixosMes: number;
  /** Pessoas que executam serviços e dividem essa estrutura. */
  pessoasProdutivas: number;
  /** Horas do serviço: por execução, ou por mês em contratos mensais. */
  horasServico: number;
  /** Deslocamento, insumos e terceiros, em R$. */
  extras: number;
  impostoPct: number;
  comissaoPct: number;
  /** Boleto, Pix, cartão. */
  taxaPct: number;
  inadimplenciaPct: number;
  margemPct: number;
};

export type PrecoServico = {
  custoHora: number;
  /** Estrutura rateada por hora faturável da equipe. */
  rateioHora: number;
  maoDeObra: number;
  rateio: number;
  extras: number;
  custoTotal: number;
  /** Imposto + comissão + taxa + inadimplência: saem do preço, não do custo. */
  deducoesPct: number;
  /** Preço que só paga a conta (lucro zero); nulo se as deduções chegam a 100%. */
  precoMinimo: number | null;
  /** Preço com a margem desejada; nulo se deduções + margem chegam a 100%. */
  precoIdeal: number | null;
  lucroIdeal: number | null;
  /** Margem que o cadastro do item mostra para chegar ao preço ideal (margem + comissão + taxa + inadimplência). */
  margemCadastroPct: number;
};

const pos = (x: number) => (Number.isFinite(x) && x > 0 ? x : 0);

/**
 * Preço de um serviço "por dentro": custo ÷ (1 − percentuais sobre a venda).
 * Custo = horas × (hora técnica + estrutura rateada) + deslocamento e insumos.
 */
export function precificarServico(e: EntradaPrecoServico): PrecoServico | null {
  const custoHora = custoHoraTecnica(e);
  const horas = pos(e.horasServico);
  if (custoHora === null || horas === 0) return null;
  const horasEquipe = Math.max(1, pos(e.pessoasProdutivas)) * e.horasMes * (e.eficienciaPct / 100);
  const rateioHora = r2(pos(e.custosFixosMes) / horasEquipe);
  const maoDeObra = r2(horas * custoHora);
  const rateio = r2(horas * rateioHora);
  const extras = r2(pos(e.extras));
  const custoTotal = r2(maoDeObra + rateio + extras);
  const venda = r2(pos(e.comissaoPct) + pos(e.taxaPct) + pos(e.inadimplenciaPct));
  const deducoesPct = r2(pos(e.impostoPct) + venda);
  const margem = pos(e.margemPct);
  const precoMinimo = deducoesPct < 100 ? r2(custoTotal / (1 - deducoesPct / 100)) : null;
  const precoIdeal = deducoesPct + margem < 100 ? r2(custoTotal / (1 - (deducoesPct + margem) / 100)) : null;
  return {
    custoHora, rateioHora, maoDeObra, rateio, extras, custoTotal, deducoesPct, precoMinimo, precoIdeal,
    lucroIdeal: precoIdeal === null ? null : r2(precoIdeal * (margem / 100)),
    margemCadastroPct: r2(margem + venda),
  };
}

/** Margem de lucro (%) que sobra ao vender por um preço já definido pelo mercado. */
export function margemNoPreco(preco: number, custoTotal: number, deducoesPct: number): number | null {
  if (!(preco > 0) || !Number.isFinite(custoTotal) || !Number.isFinite(deducoesPct)) return null;
  return r2(((preco * (1 - deducoesPct / 100) - custoTotal) / preco) * 100);
}

/**
 * Média mensal das despesas fixas pagas, só nos meses com movimento.
 * A folha vem separada: quem executa o serviço já está na hora técnica.
 */
export function mediaCustosFixos(meses: { folha: number; demais: number }[]): { estrutura: number; folha: number; meses: number } | null {
  const comMovimento = meses.filter((m) => m.folha > 0 || m.demais > 0);
  if (!comMovimento.length) return null;
  const media = (k: "folha" | "demais") => r2(comMovimento.reduce((s, m) => s + m[k], 0) / comMovimento.length);
  return { estrutura: media("demais"), folha: media("folha"), meses: comMovimento.length };
}

/** Parâmetros guardados por cargo/equipe (horas e extras variam por serviço e não são guardados). */
export const CAMPOS_PERFIL_CUSTO = ["salario", "encargos", "beneficios", "horasMes", "eficiencia", "custosFixos", "pessoas", "imposto", "comissao", "taxa", "inadimplencia", "margem"] as const;
export type CampoPerfilCusto = (typeof CAMPOS_PERFIL_CUSTO)[number];
export type PerfilCusto = { id: string; nome: string; dados: Partial<Record<CampoPerfilCusto, string>> };
export const NOME_PERFIL_CUSTO_MAX = 80;

/** Só números não negativos entram ou saem de um perfil salvo. */
export function dadosPerfilCusto(d: Record<string, unknown>): Partial<Record<CampoPerfilCusto, string>> {
  const out: Partial<Record<CampoPerfilCusto, string>> = {};
  for (const k of CAMPOS_PERFIL_CUSTO) {
    const bruto = d[k];
    if (bruto === "" || bruto === null || bruto === undefined) continue;
    const x = Number(String(bruto).replace(",", "."));
    if (Number.isFinite(x) && x >= 0) out[k] = String(x);
  }
  return out;
}

/** Erro do banco quando o script dos perfis de custo ainda não foi executado. */
export const perfisCustoNaoInstalados = (msg: string) => /fn_precificacao_perfi|precificacao_perfis|schema cache|could not find the function/i.test(msg);
