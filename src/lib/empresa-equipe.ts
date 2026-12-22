/**
 * Telas cujos dados pertencem a uma empresa (equipe, perfis, fluxos e pessoas).
 * Elas abrem dentro da ficha da empresa escolhida, para nada ser gravado na empresa errada.
 */
export const TELAS_DA_EMPRESA = ["/usuarios", "/perfil", "/fluxos", "/pessoas"] as const;

export const ehTelaDaEmpresa = (path: string) => (TELAS_DA_EMPRESA as readonly string[]).includes(path);

/** "contexto": o Master trabalha na empresa aberta; "propria": é a empresa do próprio usuário. */
export type EscopoEquipe = "contexto" | "propria" | null;

/**
 * Decide se a ficha da empresa mostra as abas de equipe.
 * Quem não é Master só vê os dados da própria empresa (o banco também só entrega esses),
 * então a ficha de outra empresa, mesmo filial, nunca mostra essas abas.
 */
export function escopoEquipe(p: { empresaId: string; operadora: boolean; isMaster: boolean; minhaEmpresaId: string }): EscopoEquipe {
  if (!p.empresaId || !p.operadora) return null;
  if (p.isMaster) return "contexto";
  return p.minhaEmpresaId !== "" && p.minhaEmpresaId === p.empresaId ? "propria" : null;
}

/**
 * As telas da empresa saem do topo de Empresas: o caminho é abrir a empresa na lista.
 * Ficam no topo só para quem não teria esse caminho (sem leitura da lista, ou cuja
 * própria empresa não aparece nela como operadora), para ninguém perder o acesso.
 */
export function abasDoTopoEmpresas<T extends { path: string }>(
  abas: T[],
  p: { podeAbrirLista: boolean; isMaster: boolean; minhaEmpresaNaLista: boolean },
): T[] {
  const temCaminho = p.podeAbrirLista && (p.isMaster || p.minhaEmpresaNaLista);
  return temCaminho ? abas.filter((a) => !ehTelaDaEmpresa(a.path)) : abas;
}
