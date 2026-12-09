import { useSyncExternalStore } from "react";

export type LinhaLote = { nome: string; ok: boolean; mensagem?: string };
export type LoteSegundoPlano = { id: number; titulo: string; total: number; feitos: number; rodando: boolean; log: LinhaLote[] };
type Execucao<T> = { titulo: string; itens: T[]; rotulo: (i: T) => string; executar: (i: T) => Promise<{ ok: boolean; mensagem?: string }>; intervalo?: number; esperar?: (ms: number) => Promise<void>; aoTerminar?: () => void; aoProgresso?: () => void };

/** Browser-session store for bulk actions that must not lock the screen; one item at a time per batch. */
export function criarLotes() {
  let lotes: LoteSegundoPlano[] = [];
  let seq = 0;
  let geracao = 0;
  const ouvintes = new Set<() => void>();
  const avisar = () => ouvintes.forEach((f) => f());
  const alterar = (id: number, f: (l: LoteSegundoPlano) => LoteSegundoPlano) => { lotes = lotes.map((l) => (l.id === id ? f(l) : l)); avisar(); };
  return {
    snapshot: () => lotes,
    subscribe: (f: () => void) => { ouvintes.add(f); return () => { ouvintes.delete(f); }; },
    ativo: () => lotes.some((l) => l.rodando),
    async iniciar<T>(e: Execucao<T>) {
      const id = ++seq; const ciclo = geracao;
      const esperar = e.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
      lotes = [...lotes, { id, titulo: e.titulo, total: e.itens.length, feitos: 0, rodando: true, log: [] }]; avisar();
      for (let i = 0; i < e.itens.length; i++) {
        if (ciclo !== geracao) return id;
        const item = e.itens[i] as T;
        let r: { ok: boolean; mensagem?: string };
        try { r = await e.executar(item); } catch (err) { r = { ok: false, mensagem: err instanceof Error ? err.message : "Erro" }; }
        if (ciclo !== geracao) return id;
        alterar(id, (l) => ({ ...l, feitos: i + 1, log: [...l.log, { nome: e.rotulo(item), ...r }] }));
        e.aoProgresso?.();
        if (e.intervalo && i < e.itens.length - 1) await esperar(e.intervalo);
      }
      alterar(id, (l) => ({ ...l, rodando: false }));
      e.aoTerminar?.();
      return id;
    },
    dispensar(id: number) { lotes = lotes.filter((l) => l.id !== id || l.rodando); avisar(); },
    reset() { geracao++; lotes = []; avisar(); },
  };
}

export const lotesSegundoPlano = criarLotes();
const vazio: LoteSegundoPlano[] = [];
export function useLotesSegundoPlano() {
  return useSyncExternalStore(lotesSegundoPlano.subscribe, lotesSegundoPlano.snapshot, () => vazio);
}
