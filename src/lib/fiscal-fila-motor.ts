export type EstadoFiscal = 'fila' | 'enviando' | 'processando' | 'autorizada' | 'erro' | 'aguardando' | 'cancelada';
export type ItemFiscal = { id: string; empresaId: string; rotulo: string; estado: EstadoFiscal; erro: string; consultas: number };
type NotaEntrada = { id: string; status: string; rotulo?: string };
type NotaAtual = { status: string; erro?: string };
type Dependencias = {
  acao: (acao: 'emitir' | 'consultar', id: string, empresaId: string) => Promise<{ status?: string; erro?: string }>;
  mudou: () => void;
  esperar: (ms: number) => Promise<void>;
  lerNota?: (id: string, empresaId: string) => Promise<NotaAtual>;
};
const chave = (n: { id: string; empresaId: string }) => `${n.empresaId}:${n.id}`;
const ativos = new Set<EstadoFiscal>(['fila', 'enviando', 'processando']);
const vazia: ItemFiscal[] = [];

/** Browser-session queue: one action at a time, no automatic re-emission after an uncertain response. */
export function criarFilaFiscal(d: Dependencias) {
  let itens: ItemFiscal[] = vazia;
  let rodando = false;
  let pausada = false;
  let geracao = 0;
  const ouvintes = new Set<() => void>();
  const avisar = () => ouvintes.forEach(f => f());
  const alterar = (n: ItemFiscal, patch: Partial<ItemFiscal>) => {
    itens = itens.map(i => chave(i) === chave(n) ? { ...i, ...patch } : i);
    avisar();
  };
  const resultado = (n: ItemFiscal, status: string | undefined, consulta: boolean) => {
    if (status === 'autorizada') alterar(n, { estado: 'autorizada', erro: '' });
    else if (status === 'erro' || status === 'cancelada' || status === 'cancelado') alterar(n, { estado: status === 'erro' ? 'erro' : 'cancelada', erro: status === 'erro' ? 'Nota rejeitada. Consulte o motivo em Notas Fiscais.' : '' });
    else if (status === 'processando') alterar(n, { estado: 'processando', erro: '' });
    else alterar(n, { estado: 'aguardando', erro: consulta ? 'Status ainda não confirmado. Consulte a nota antes de tentar emitir novamente.' : 'O serviço não confirmou o status. Consulte a nota; não reenvie sem verificar.' });
  };
  async function executar() {
    if (rodando || pausada) return;
    rodando = true;
    const ciclo = geracao;
    try {
      while (ciclo === geracao && !pausada) {
        const pendente = itens.find(i => i.estado === 'fila');
        const n = pendente ?? itens.find(i => i.estado === 'processando');
        if (!n) break;
        const consulta = !pendente;
        if (consulta) {
          await d.esperar(10_000);
          if (ciclo !== geracao || pausada) break;
          // Newly queued emissions take priority over status polling.
          if (itens.some(i => i.estado === 'fila')) continue;
        }
        alterar(n, consulta ? { consultas: n.consultas + 1 } : { estado: 'enviando' });
        let statusMudou = true;
        try {
          const r = await d.acao(consulta ? 'consultar' : 'emitir', n.id, n.empresaId);
          if (ciclo !== geracao) break;
          statusMudou = !consulta || r.status !== n.estado;
          resultado(n, r.status, consulta);
          if (r.status === 'erro' && r.erro) alterar(n, { erro: r.erro });
          if (consulta && r.status === 'processando' && n.consultas + 1 >= 30) alterar(n, { estado: 'aguardando', erro: 'Autorização ainda pendente. Atualize o status em Notas Fiscais.' });
        } catch (e) {
          if (ciclo !== geracao) break;
          alterar(n, { estado: 'aguardando', erro: e instanceof Error ? e.message : 'Falha ao consultar o serviço fiscal.' });
        }
        if (statusMudou) d.mudou();
        // Rotate processing items so one slow note cannot starve the others.
        itens = [...itens.filter(i => chave(i) !== chave(n)), ...itens.filter(i => chave(i) === chave(n))];
        avisar();
        if (!consulta) await d.esperar(1_000);
      }
    } finally {
      rodando = false;
      if (ciclo !== geracao && itens.some(i => ativos.has(i.estado))) void executar();
    }
  }
  return {
    snapshot: () => itens,
    serverSnapshot: () => vazia,
    subscribe: (f: () => void) => { ouvintes.add(f); return () => { ouvintes.delete(f); }; },
    pausada: () => pausada,
    ativa: () => itens.some(i => ativos.has(i.estado)),
    enfileirar(empresaId: string, notas: NotaEntrada[]) {
      let adicionadas = 0;
      for (const n of notas) {
        if (!['rascunho', 'erro', 'processando'].includes(n.status)) continue;
        const existente = itens.find(i => i.id === n.id && i.empresaId === empresaId);
        if (existente && (ativos.has(existente.estado) || existente.estado === 'autorizada' || existente.estado === 'aguardando')) continue;
        itens = [...itens.filter(i => !(i.id === n.id && i.empresaId === empresaId)), { id: n.id, empresaId, rotulo: n.rotulo || `Nota ${n.id.slice(0, 8)}`, estado: n.status === 'processando' ? 'processando' : 'fila', erro: '', consultas: 0 }];
        adicionadas++;
      }
      avisar();
      void executar();
      return adicionadas;
    },
    pausar(valor: boolean) { pausada = valor; itens = [...itens]; avisar(); if (!valor) void executar(); },
    consultar(n: ItemFiscal) { if (n.estado !== 'aguardando') return; alterar(n, { estado: 'processando', consultas: 0, erro: '' }); void executar(); },
    async tentarNovamente(n: ItemFiscal) {
      const atual = itens.find(i => chave(i) === chave(n));
      if (!atual || !['aguardando', 'erro'].includes(atual.estado) || !d.lerNota) return;
      const ciclo = geracao;
      // Reserve locally before awaiting so repeated clicks cannot queue duplicate emissions.
      alterar(atual, { estado: 'enviando', erro: '' });
      try {
        const nota = await d.lerNota(n.id, n.empresaId);
        if (ciclo !== geracao) return;
        if (['rascunho', 'erro'].includes(nota.status)) {
          alterar(atual, { estado: 'fila', consultas: 0, erro: '' });
        } else {
          resultado(atual, nota.status, true);
          if (nota.erro) alterar(atual, { erro: nota.erro });
        }
        d.mudou();
        void executar();
      } catch (e) {
        if (ciclo === geracao) alterar(atual, { estado: 'aguardando', erro: e instanceof Error ? e.message : 'Não foi possível confirmar a situação da nota. Nenhum reenvio foi realizado.' });
      }
    },
    cancelarPendentes() { itens = itens.map(i => i.estado === 'fila' ? { ...i, estado: 'cancelada', erro: 'Retirada da fila; rascunho preservado.' } : i); avisar(); },
    limparConcluidas() { itens = itens.filter(i => ativos.has(i.estado) || i.estado === 'aguardando'); avisar(); },
    dispensar(n: ItemFiscal) { if (ativos.has(n.estado)) return; itens = itens.filter(i => chave(i) !== chave(n)); avisar(); },
    reset() { geracao++; itens = vazia; pausada = false; avisar(); },
  };
}