import { useSyncExternalStore } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { acaoFiscal, fiscalRpc } from './fiscal-api';
import { invalidarFiscal } from './fiscal-cache';
import { criarFilaFiscal } from './fiscal-fila-motor';

let cliente: QueryClient | null = null;
export const filaFiscal = criarFilaFiscal({
  lerNota: async (id, empresaId) => {
    const notas = await fiscalRpc('fn_fiscal_notas', { p_empresa_id: empresaId });
    const n = notas.find(nota => String(nota['id']) === id);
    if (!n) throw new Error('Nota não encontrada no sistema. Confira o registro em Notas Fiscais; nenhum reenvio foi realizado.');
    return { status: String(n['status']), erro: String(n['erro'] ?? '') };
  },
  acao: async (acao, id, empresaId) => {
    const r = await acaoFiscal(acao, id, empresaId);
    if (r.status !== 'erro') return r;
    try {
      const notas = await fiscalRpc('fn_fiscal_notas', { p_empresa_id: empresaId });
      const n = notas.find(nota => String(nota['id']) === id);
      return { ...r, erro: String(n?.['erro'] ?? 'Nota rejeitada. Consulte o motivo em Notas Fiscais.') };
    } catch { return r; }
  },
  esperar: ms => new Promise(resolve => setTimeout(resolve, ms)),
  mudou: () => { if (cliente) void invalidarFiscal(cliente); },
});
export function configurarFilaFiscal(qc: QueryClient) { cliente = qc; }
export function useFilaFiscal() {
  return useSyncExternalStore(filaFiscal.subscribe, filaFiscal.snapshot, filaFiscal.serverSnapshot);
}