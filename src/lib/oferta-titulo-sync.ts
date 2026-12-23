import { num, round2 } from "@/lib/orcamentos";
import type { Row } from "@/lib/row";

/**
 * Valor que o lançamento a receber deveria ter segundo a Oferta vinculada.
 * - Mensalidade (gerada pela Oferta ou série manual vinculada): mensalidade da Oferta.
 * - Lançamento manual vinculado a Oferta só de implantação: total líquido.
 * - Parcelas de implantação geradas pela própria Oferta: null (seguem o parcelamento).
 */
export function valorEsperadoDoTitulo(titulo: Row, oferta: Row): number | null {
  // Faturamento misto: cada pagador tem sua parte, não o total da Oferta.
  if (oferta["faturamento_misto"] === true || titulo["cliente_atendido_id"]) return null;
  const mensal = round2(num(oferta["total_recorrente"]));
  const liquido = round2(num(oferta["total_liquido"]));
  const geradoPelaOferta = titulo["origem_tipo"] === "oferta";
  const ehMensalidade = /mensalidade/i.test(String(titulo["descricao"] ?? "")) || titulo["categoria"] === "Mensalidade de contrato";
  if (geradoPelaOferta) return ehMensalidade && mensal > 0 ? mensal : null;
  if (mensal > 0) return mensal;
  return liquido > 0 ? liquido : null;
}

export interface DivergenciaImplantacao {
  /** Total de implantação da Oferta (total líquido). */
  esperado: number;
  /** Soma das parcelas de implantação lançadas (recebidas + em aberto). */
  lancado: number;
  /** esperado − lancado: positivo quando o financeiro está abaixo da Oferta. */
  diferenca: number;
  parcelas: number;
  emAberto: number;
}

const MENSALIDADE = (t: Row) => /mensalidade/i.test(String(t["descricao"] ?? "")) || t["categoria"] === "Mensalidade de contrato";

/** Parcela de implantação/venda gerada pela própria Oferta (não é mensalidade). */
export const ehParcelaImplantacao = (t: Row): boolean => t["origem_tipo"] === "oferta" && !MENSALIDADE(t);

/**
 * Compara a soma das parcelas de implantação geradas pela Oferta com o total dela.
 * Só avisa: nada é recalculado, porque há parcelas recebidas e notas já emitidas.
 * Devolve null quando bate (tolerância de 1 centavo por parcela) ou quando não há como comparar
 * (Oferta sem total, sem parcelas, ou com serviços de cronograma próprio).
 */
export function divergenciaImplantacao(titulos: Row[], oferta: Row): DivergenciaImplantacao | null {
  const esperado = round2(num(oferta["total_liquido"]));
  if (esperado <= 0) return null;
  if (Array.isArray(oferta["parcelas_servicos"]) && oferta["parcelas_servicos"].length) return null;
  const id = String(oferta["id"] ?? "");
  const meus = titulos.filter((t) => ehParcelaImplantacao(t) && String(t["origem_id"] ?? "") === id
    && String(t["tipo"] ?? "receber") === "receber" && String(t["status"] ?? "aberto") !== "cancelado");
  if (!meus.length) return null;
  const lancado = round2(meus.reduce((s, t) => s + num(t["valor"]), 0));
  const diferenca = round2(esperado - lancado);
  if (Math.abs(diferenca) <= Math.max(0.01, meus.length * 0.01) + 1e-9) return null;
  return { esperado, lancado, diferenca, parcelas: meus.length, emAberto: meus.filter((t) => String(t["status"] ?? "aberto") === "aberto").length };
}

/** Parcela esperada pela Oferta (saída de titulosDaOferta). */
export type ParcelaEsperada = { descricao: string; categoria: string; valor: number; parceiro_id: string | null; parcela_n: number; cliente_atendido_id?: string | null };

export interface AjusteParcela { id: string; descricao: string; vencimento: string; de: number; para: number; cobrancaEnviada: boolean; esperada: ParcelaEsperada }
export interface ComplementoOferta { parceiro_id: string | null; cliente_atendido_id: string | null; valor: number }
export interface PlanoAjusteOferta {
  /** Parcelas em aberto que passam a ter o valor da Oferta. */
  ajustes: AjusteParcela[];
  /** Diferença das parcelas já recebidas, por pagador (vira um título complementar em aberto). */
  complementos: ComplementoOferta[];
  /** Parcelas já recebidas acima do valor da Oferta: só informado, nada é lançado. */
  recebidoAMais: number;
  /** Parcelas lançadas que não existem mais no parcelamento da Oferta: ficam como estão. */
  semPar: number;
}

const COMPLEMENTO = /complemento/i;
/** Título complementar criado pelo ajuste (diferença de parcelas já recebidas). */
export const ehComplementoOferta = (t: Row): boolean => t["origem_tipo"] === "oferta" && COMPLEMENTO.test(String(t["descricao"] ?? ""));

const chaveDescricao = (d: unknown, parceiro: unknown) => `${String(d ?? "").replace(/#/g, "").replace(/\s+/g, " ").trim().toLowerCase()}|${String(parceiro ?? "")}`;

/**
 * Plano para igualar as parcelas de implantação/venda ao que a Oferta prevê.
 * - Parcela em aberto: recebe o valor previsto para ela na Oferta.
 * - Parcela já recebida: não é tocada; o que faltou vira complemento por pagador
 *   (descontado o complemento que já existir, para o ajuste poder ser repetido sem duplicar).
 * - Mensalidades e canceladas ficam fora.
 */
export function planoAjusteOferta(titulos: Row[], esperadas: ParcelaEsperada[], ofertaId: string): PlanoAjusteOferta {
  const meus = titulos.filter((t) => ehParcelaImplantacao(t) && String(t["origem_id"] ?? "") === ofertaId
    && String(t["tipo"] ?? "receber") === "receber" && String(t["status"] ?? "aberto") !== "cancelado");
  const impl = esperadas.filter((e) => e.categoria !== "Mensalidade de contrato");
  const porDescricao = new Map(impl.map((e) => [chaveDescricao(e.descricao, e.parceiro_id), e]));
  const ajustes: AjusteParcela[] = [];
  const falta = new Map<string, ComplementoOferta>();
  let semPar = 0;
  const somar = (parceiro: string | null, atendido: string | null, v: number) => {
    const k = String(parceiro ?? "");
    const a = falta.get(k) ?? { parceiro_id: parceiro, cliente_atendido_id: atendido, valor: 0 };
    a.valor = round2(a.valor + v);
    falta.set(k, a);
  };
  for (const t of meus) {
    const parceiro = (t["parceiro_id"] as string | null) ?? null;
    const atendido = (t["cliente_atendido_id"] as string | null) ?? null;
    const valor = round2(num(t["valor"]));
    if (ehComplementoOferta(t)) { somar(parceiro, atendido, -valor); continue; }
    const e = porDescricao.get(chaveDescricao(t["descricao"], parceiro));
    if (!e) { semPar++; continue; }
    const para = round2(e.valor);
    if (String(t["status"] ?? "aberto") === "aberto") {
      if (Math.abs(para - valor) >= 0.01) ajustes.push({ id: String(t["id"] ?? ""), descricao: String(t["descricao"] ?? ""),
        vencimento: String(t["vencimento"] ?? "").slice(0, 10), de: valor, para, cobrancaEnviada: !!t["cobranca_enviada_em"], esperada: e });
    } else somar(parceiro, atendido, round2(para - valor));
  }
  const saldos = [...falta.values()];
  return {
    ajustes,
    complementos: saldos.filter((c) => c.valor >= 0.01),
    recebidoAMais: round2(saldos.filter((c) => c.valor <= -0.01).reduce((s, c) => s - c.valor, 0)),
    semPar,
  };
}

/** O plano muda alguma coisa no Financeiro? */
export const planoTemAjuste = (p: PlanoAjusteOferta): boolean => p.ajustes.length > 0 || p.complementos.length > 0;
