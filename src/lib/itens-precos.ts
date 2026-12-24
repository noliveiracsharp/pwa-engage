/** Precisão do preço unitário do catálogo; os totais financeiros continuam em centavos. */
export const arredondarPrecoItem = (valor: number): number => Math.round((valor + Number.EPSILON) * 10000) / 10000;

export function vendaDoItem(custo: number, margem: number, imposto: number): number | null {
  const divisor = 1 - margem / 100 - imposto / 100;
  return custo > 0 && divisor > 0 ? arredondarPrecoItem(custo / divisor) : null;
}

/** Margem e imposto são percentuais do preço de venda, não acréscimos sobre o custo. */
export function custoDoItem(venda: number, margem: number, imposto: number): number | null {
  if (![venda, margem, imposto].every(Number.isFinite) || venda <= 0 || margem < 0 || imposto < 0 || margem + imposto >= 100) return null;
  return arredondarPrecoItem(venda * (1 - margem / 100 - imposto / 100));
}