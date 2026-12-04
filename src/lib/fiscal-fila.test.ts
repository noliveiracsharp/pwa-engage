import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { criarFilaFiscal } from './fiscal-fila-motor';

type AcaoTeste = (tipo: string, id: string, empresa: string) => Promise<{ status?: string; erro?: string }>;
function preparar(acao: Mock<AcaoTeste> = vi.fn(async (tipo: string, _id: string, _empresa: string) => ({ status: tipo === 'emitir' ? 'processando' : 'autorizada' }))) {
  const mudou = vi.fn();
  const fila = criarFilaFiscal({ acao, mudou, esperar: ms => new Promise(resolve => setTimeout(resolve, ms)) });
  return { fila, acao, mudou };
}
describe('fila de notas fiscais', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it('não duplica a mesma nota nem envia notas já autorizadas', async () => {
    const { fila, acao } = preparar();
    const notas = [{ id: '1', status: 'rascunho' }, { id: '1', status: 'rascunho' }, { id: '2', status: 'autorizada' }];
    expect(fila.enfileirar('empresa', notas)).toBe(1);
    expect(fila.enfileirar('empresa', notas)).toBe(0);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(acao.mock.calls).toEqual([['emitir', '1', 'empresa'], ['consultar', '1', 'empresa']]);
    expect(fila.snapshot()[0]?.estado).toBe('autorizada');
    expect(fila.enfileirar('empresa', notas)).toBe(0);
  });
  it('continua ao desmontar a tela e só conta autorização depois da consulta', async () => {
    const { fila, acao, mudou } = preparar();
    const unsubscribe = fila.subscribe(vi.fn());
    fila.enfileirar('empresa', [{ id: '1', status: 'rascunho' }, { id: '2', status: 'rascunho' }]);
    unsubscribe();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fila.snapshot().map(n => n.estado)).toEqual(['processando', 'processando']);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fila.snapshot().every(n => n.estado === 'autorizada')).toBe(true);
    expect(acao).toHaveBeenCalledTimes(4);
    expect(mudou).toHaveBeenCalledTimes(4);
  });
  it('uma falha não bloqueia outras notas e consulta sem reenviar a incerta', async () => {
    const acao = vi.fn(async (tipo: string, id: string, _empresa: string) => {
      if (tipo === 'emitir' && id === '1') throw new Error('Sem resposta');
      return { status: tipo === 'emitir' ? 'processando' : 'autorizada' };
    });
    const { fila } = preparar(acao);
    fila.enfileirar('empresa', [{ id: '1', status: 'rascunho' }, { id: '2', status: 'rascunho' }]);
    await vi.advanceTimersByTimeAsync(12_000);
    const incerta = fila.snapshot().find(n => n.id === '1');
    expect(incerta?.estado).toBe('aguardando');
    expect(incerta?.erro).toBe('Sem resposta');
    expect(fila.snapshot().find(n => n.id === '2')?.estado).toBe('autorizada');
    expect(fila.enfileirar('empresa', [{ id: '1', status: 'erro' }])).toBe(0);
    if (!incerta) throw new Error('Nota ausente');
    fila.consultar(incerta);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fila.snapshot().find(n => n.id === '1')?.estado).toBe('autorizada');
    expect(acao.mock.calls.filter(c => c[0] === 'emitir' && c[1] === '1')).toHaveLength(1);
  });
  it('pausa e retoma sem duplicar a emissão em andamento', async () => {
    const { fila, acao } = preparar();
    fila.enfileirar('empresa', [{ id: '1', status: 'rascunho' }, { id: '2', status: 'rascunho' }]);
    fila.pausar(true);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(acao).toHaveBeenCalledTimes(1);
    fila.pausar(false);
    await vi.advanceTimersByTimeAsync(21_000);
    expect(acao.mock.calls.filter(c => c[0] === 'emitir')).toHaveLength(2);
    expect(fila.snapshot().every(n => n.estado === 'autorizada')).toBe(true);
  });
  it('retira apenas as notas não transmitidas sem cancelar notas no fisco', async () => {
    const { fila, acao } = preparar();
    fila.enfileirar('empresa', [{ id: '1', status: 'rascunho' }, { id: '2', status: 'rascunho' }]);
    fila.cancelarPendentes();
    await vi.advanceTimersByTimeAsync(11_000);
    expect(fila.snapshot().find(n => n.id === '2')?.estado).toBe('cancelada');
    expect(acao.mock.calls).toEqual([['emitir', '1', 'empresa'], ['consultar', '1', 'empresa']]);
  });
  it('mantém o escopo de empresa em cada chamada mesmo ao trocar de tela', async () => {
    const { fila, acao } = preparar();
    fila.enfileirar('a', [{ id: '1', status: 'rascunho' }]);
    fila.enfileirar('b', [{ id: '1', status: 'rascunho' }]);
    await vi.advanceTimersByTimeAsync(22_000);
    expect(acao.mock.calls).toEqual([['emitir', '1', 'a'], ['emitir', '1', 'b'], ['consultar', '1', 'a'], ['consultar', '1', 'b']]);
  });
  it('limpa a fila no logout e ignora respostas antigas', async () => {
    let resolver: ((r: { status: string }) => void) | undefined;
    const acao = vi.fn((_tipo: string, _id: string, _empresa: string) => new Promise<{ status: string }>(resolve => { resolver = resolve; }));
    const { fila, mudou } = preparar(acao);
    fila.enfileirar('empresa', [{ id: '1', status: 'rascunho' }, { id: '2', status: 'rascunho' }]);
    fila.reset();
    resolver?.({ status: 'processando' });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fila.snapshot()).toEqual([]);
    expect(acao).toHaveBeenCalledTimes(1);
    expect(mudou).not.toHaveBeenCalled();
  });
  it('não reemite notas já em processamento e limita consultas automáticas', async () => {
    const acao = vi.fn(async (_tipo: string, _id: string, _empresa: string) => ({ status: 'processando' }));
    const { fila, mudou } = preparar(acao);
    fila.enfileirar('empresa', [{ id: '1', status: 'processando' }]);
    await vi.advanceTimersByTimeAsync(310_000);
    expect(acao).toHaveBeenCalledTimes(30);
    expect(acao.mock.calls.every(c => c[0] === 'consultar')).toBe(true);
    expect(fila.snapshot()[0]?.estado).toBe('aguardando');
    expect(mudou).not.toHaveBeenCalled();
  });
  it('exibe rejeição real e não informa aprovação em respostas sem status', async () => {
    const { fila } = preparar(vi.fn(async (_tipo: string, id: string, _empresa: string) => id === '1' ? { status: 'erro', erro: 'Cadastro fiscal inválido' } : {}));
    fila.enfileirar('empresa', [{ id: '1', status: 'erro' }, { id: '2', status: 'rascunho' }]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fila.snapshot().find(n => n.id === '1')?.erro).toBe('Cadastro fiscal inválido');
    expect(fila.snapshot().find(n => n.id === '2')?.estado).toBe('aguardando');
    expect(fila.snapshot().some(n => n.estado === 'autorizada')).toBe(false);
  });
  it('nova tentativa lê rascunho corrigido e emite uma única vez mesmo com clique repetido', async () => {
    const acao = vi.fn<AcaoTeste>(async (_tipo: string, _id: string, _empresa: string) => { throw new Error('IBGE ausente'); });
    const lerNota = vi.fn(async (_id: string, _empresa: string) => ({ status: 'rascunho' }));
    const fila = criarFilaFiscal({ acao, lerNota, mudou: vi.fn(), esperar: ms => new Promise(resolve => setTimeout(resolve, ms)) });
    fila.enfileirar('empresa', [{ id: 'jp2', status: 'rascunho' }]);
    await vi.advanceTimersByTimeAsync(1_000);
    const nota = fila.snapshot()[0];
    if (!nota) throw new Error('Nota ausente');
    acao.mockResolvedValue({ status: 'autorizada' });
    await Promise.all([fila.tentarNovamente(nota), fila.tentarNovamente(nota)]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(lerNota.mock.calls).toEqual([['jp2', 'empresa']]);
    expect(acao.mock.calls).toEqual([['emitir', 'jp2', 'empresa'], ['emitir', 'jp2', 'empresa']]);
    expect(fila.snapshot()[0]?.estado).toBe('autorizada');
  });
  it.each(['autorizada', 'processando'])('nova tentativa não reemite nota salva como %s', async status => {
    const acao = vi.fn(async (tipo: string, _id: string, _empresa: string) => {
      if (tipo === 'emitir') throw new Error('Resposta indisponível');
      return { status: 'autorizada' };
    });
    const lerNota = vi.fn(async () => ({ status }));
    const fila = criarFilaFiscal({ acao, lerNota, mudou: vi.fn(), esperar: ms => new Promise(resolve => setTimeout(resolve, ms)) });
    fila.enfileirar('empresa', [{ id: '1', status: 'rascunho' }]);
    await vi.advanceTimersByTimeAsync(1_000);
    const nota = fila.snapshot()[0];
    if (!nota) throw new Error('Nota ausente');
    await fila.tentarNovamente(nota);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(acao.mock.calls.filter(c => c[0] === 'emitir')).toHaveLength(1);
    expect(fila.snapshot()[0]?.estado).toBe('autorizada');
  });
  it('não reenvia se a nota foi excluída ou se a leitura falhar', async () => {
    const acao = vi.fn(async (_tipo: string, _id: string, _empresa: string) => { throw new Error('Falha'); });
    const fila = criarFilaFiscal({ acao, lerNota: async () => { throw new Error('Nota não encontrada no sistema'); }, mudou: vi.fn(), esperar: ms => new Promise(resolve => setTimeout(resolve, ms)) });
    fila.enfileirar('empresa', [{ id: '1', status: 'rascunho' }]);
    await vi.advanceTimersByTimeAsync(1_000);
    const nota = fila.snapshot()[0];
    if (!nota) throw new Error('Nota ausente');
    await fila.tentarNovamente(nota);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(acao).toHaveBeenCalledTimes(1);
    expect(fila.snapshot()[0]?.erro).toBe('Nota não encontrada no sistema');
  });
});