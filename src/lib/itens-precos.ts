/** Precisão do preço unitário do catálogo; os totais financeiros continuam em centavos. */
export const arredondarPrecoItem = (valor: number): number => Math.round((valor + Number.EPSILON) * 10000) / 10000;

export function vendaDoItem(custo: number, margem: number, imposto: number): number | null {
  const divisor = 1 - margem / 100 - imposto / 100;
  return custo > 0 && divisor > 0 ? arredondarPrecoItem(custo / divisor) : null;
}