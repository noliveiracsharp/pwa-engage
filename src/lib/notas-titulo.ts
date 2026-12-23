import { descricaoItemCompleta } from "@/lib/item-nome";
import { num, round2, textoDetalhe } from '@/lib/orcamentos';
import type { Row } from '@/lib/row';
import type { ItemNota, RascunhoNota, TipoNota } from '@/lib/notas-fiscais';

export class RateioDivergente extends Error {
  constructor(public valorTitulo: number, public somaItens: number, public diferenca: number) {
    super(`Os itens não fecham com o valor do título (título ${valorTitulo.toFixed(2)}, itens ${somaItens.toFixed(2)}). Revise o rateio antes de emitir.`);
  }
}

/** Rateio financeiro não prova a natureza fiscal: origem/catalogo ou escolha explícita são necessários. */
export function notasDoTitulo(t: Row, linhas: Row[], catalogo: Map<string, Row>, tipoManual: TipoNota): RascunhoNota[] {
  if (t['tipo'] !== 'receber' || t['status'] === 'cancelado' || num(t['valor']) <= 0) throw new Error('Selecione um título a receber válido.');
  const parceiro = String(t['parceiro_id'] ?? '') || null;
  const fontes = linhas.length ? linhas : [{ descricao: t['descricao'], quantidade: 1, valor: t['valor'] }];
  const soma = fontes.reduce((s, l) => s + num(l['valor']), 0);
  const dif = round2(soma - num(t['valor']));
  if (Math.abs(dif) > 0.01) throw new RateioDivergente(num(t['valor']), round2(soma), dif);
  const grupos = new Map<TipoNota, RascunhoNota>();
  for (const l of fontes) {
    const cat = catalogo.get(String(l['item_id'] ?? ''));
    const natureza = l['natureza'] ?? cat?.['natureza'];
    const tipo = natureza ? (natureza === 'produto' ? 'nfe' : 'nfse') : tipoManual;
    const total = round2(num(l['valor']));
    if (total <= 0) throw new Error('Itens com valor nulo ou negativo precisam de revisão fiscal.');
    const quantidade = num(l['quantidade']) || 1;
    const item: ItemNota = { ...(String(cat?.['codigo'] ?? '').trim() ? { codigo_produto: String(cat?.['codigo']).trim() } : {}), item_id: String(l['item_id'] ?? '') || null, descricao: descricaoItemCompleta(cat, String(cat?.['marca'] ?? ''), textoDetalhe(l['descricao'] ?? t['descricao'])), quantidade,
      valor_unitario: total / quantidade, total, ncm: String(cat?.['ncm'] ?? '') || undefined,
      cfop: String(cat?.['cfop_padrao'] ?? '') || undefined, lc116: String(cat?.['lc116'] ?? '') || undefined };
    const g = grupos.get(tipo) ?? { tipo, parceiro_id: parceiro, valor: 0, itens: [] };
    g.itens.push(item); g.valor = round2(g.valor + total); grupos.set(tipo, g);
  }
  return [...grupos.values()];
}
