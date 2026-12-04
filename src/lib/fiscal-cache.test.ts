import { QueryClient } from '@tanstack/react-query';
import { expect, it } from 'vitest';
import { invalidarFiscal } from './fiscal-cache';

it('exclusão do rascunho invalida notas e recebíveis, inclusive caches de telas desmontadas', async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const chaves = [
    ['fiscal-notas', 'empresa'], ['fiscal-notas', 'empresa', 'titulo'],
    ['table', 'notas_fiscais'], ['table', 'financeiro_titulos', 'ctx', 'empresa'],
    ['fiscal-origens', 'empresa', 'titulo'],
  ];
  chaves.forEach(chave => qc.setQueryData(chave, [{ id: 'rascunho' }]));
  qc.setQueryData(['table', 'itens'], [{ id: 'produto' }]);
  await invalidarFiscal(qc);
  chaves.forEach(chave => expect(qc.getQueryState(chave)?.isInvalidated).toBe(true));
  expect(qc.getQueryState(['table', 'itens'])?.isInvalidated).toBe(false);
  qc.clear();
});