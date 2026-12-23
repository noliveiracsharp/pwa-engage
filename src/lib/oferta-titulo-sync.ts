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
