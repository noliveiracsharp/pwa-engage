import type { QueryClient } from '@tanstack/react-query';

/** All views of the same fiscal lifecycle must be invalidated together. */
export async function invalidarFiscal(qc: QueryClient) {
  await Promise.all([
    qc.invalidateQueries({ queryKey: ['fiscal-notas'] }),
    qc.invalidateQueries({ queryKey: ['table', 'notas_fiscais'] }),
    qc.invalidateQueries({ queryKey: ['table', 'financeiro_titulos'] }),
    qc.invalidateQueries({ queryKey: ['fiscal-origens'] }),
  ]);
}