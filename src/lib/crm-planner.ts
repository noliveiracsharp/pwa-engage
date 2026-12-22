import { supabase } from '@/integrations/supabase/client';
export type AniversarioPlanner = { id: string; cliente_id: string; nome: string; cargo: string; cliente: string; telefone: string | null; email: string | null; dia: string };
export type FiltroInatividade = 'todos' | '30' | '60' | 'nunca';
export const FILTROS_INATIVIDADE = [{ value: 'todos', label: 'Todos' }, { value: '30', label: 'Sem contato há mais de 30 dias' }, { value: '60', label: 'Sem contato há mais de 60 dias' }, { value: 'nunca', label: 'Nunca contatados' }];
export function passaInatividade(ultimo: string | null, hoje: string, filtro: FiltroInatividade) {
  if (filtro === 'todos') return true;
  if (filtro === 'nunca') return ultimo === null;
  if (!ultimo) return false;
  const dias = Math.round((Date.parse(`${hoje}T12:00:00Z`) - Date.parse(`${ultimo.slice(0, 10)}T12:00:00Z`)) / 86400000);
  return dias > Number(filtro);
}
export async function lerCrmPlanner<T>(nome: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(nome as never, args as never);
  if (error) throw new Error(error.code === 'PGRST202' || error.code === '42883' ? 'Integração do CRM pendente: execute conectcon-crm-planner.sql.' : 'Não foi possível consultar o CRM. Tente novamente.');
  return data as T;
}
export function telefoneContato(telefone: string | null) {
  const n = (telefone ?? '').replace(/\D/g, '');
  return n.length === 10 || n.length === 11 ? `55${n}` : n;
}
