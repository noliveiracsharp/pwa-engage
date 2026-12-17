/** Empresa padrão do Master: escolhida com a estrela no topo e guardada neste navegador, por usuário. */
export const chaveEmpresaPadrao = (usuarioId: string) => `atendeai.empresaPadrao:${usuarioId}`;

/** Clicar na estrela da empresa que já é a padrão remove a marcação; em outra, troca. */
export function alternarEmpresaPadrao(padrao: string | null, id: string): string | null {
  return !id || padrao === id ? null : id;
}

/** Ao sair, o próximo acesso começa na empresa padrão; sem padrão, continua na última usada. */
export function empresaAoSair(padrao: string | null, atual: string | null): string | null {
  return padrao || atual;
}
