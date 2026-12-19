import { describe, it, expect, vi, beforeEach } from 'vitest';
const mock = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: mock }));
import { consultaContagem, lerTabela, tabelaLeitura } from './procedures-lista';
describe('consultas nunca retornam às tabelas', () => {
 beforeEach(() => { vi.clearAllMocks(); });
 it('contagem pede somente cabeçalhos na chamada da RPC',()=>{
  consultaContagem('pessoas');
  expect(mock.rpc).toHaveBeenCalledWith('fn_lista_pessoas',{}, {count:'exact',head:true});
  expect(mock.from).not.toHaveBeenCalled();
 });
 it('mantém erro de autorização e não consulta a tabela', async () => {
  const denied = { data: null, error: { code: '42501', message: 'Sem permissão' } };
  mock.rpc.mockReturnValue(Promise.resolve(denied));
  expect(await lerTabela('usuarios', q => q)).toEqual(denied);
  expect(mock.from).not.toHaveBeenCalled();
 });
 it('procedure ausente informa instalação e não abre caminho direto', async () => {
  mock.rpc.mockReturnValue(Promise.resolve({data:null,error:{code:'PGRST202',message:'missing'}}));
  const r=await lerTabela('itens',q=>q);
  expect(r.error.message).toContain('conectcon-consultas-sem-asterisco.sql');
  expect(mock.from).not.toHaveBeenCalled();
 });
 it('preserva filtros, ordem, projeção e paginação',async()=>{
  const q:any={eq:vi.fn(),order:vi.fn(),range:vi.fn(),select:vi.fn(),then:(ok:any)=>Promise.resolve({data:[{id:'1'}],error:null}).then(ok)};
  for(const m of ['eq','order','range','select'])q[m].mockReturnValue(q);
  mock.rpc.mockReturnValue(q);
  expect(await tabelaLeitura('documentos_oficiais').eq('empresa_id','A').select('id,titulo').order('titulo').range(0,199)).toEqual({data:[{id:'1'}],error:null});
  expect(mock.rpc).toHaveBeenCalledWith('fn_lista_documentos_oficiais');
  expect(q.eq).toHaveBeenCalledWith('empresa_id','A');expect(q.range).toHaveBeenCalledWith(0,199);
  expect(q.select).toHaveBeenCalledWith('id,titulo');expect(q.order).toHaveBeenCalledWith('titulo');
  expect(mock.from).not.toHaveBeenCalled();
 });
});
