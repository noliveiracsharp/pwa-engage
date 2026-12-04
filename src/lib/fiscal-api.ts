import { supabase } from '@/integrations/supabase/client';
import type { Row } from '@/lib/row';
export async function fiscalRpc<T = Row[]>(nome: string, args: Record<string, unknown>): Promise<T> {
 const {data,error} = await (supabase.rpc as any)(nome,args);
 if(error) throw new Error(/schema cache|does not exist|Could not find/i.test(error.message) ? 'Instale o SQL de Notas por Contas a Receber antes de continuar.' : error.message);
 return data as T;
}
export async function acaoFiscal(acao: string,id: string,empresaId: string,motivo: string|null = null) {
 const {data,error} = await supabase.functions.invoke('notas-fiscais',{body:{acao,id,empresa_id:empresaId,motivo}});
 if(error || data?.erro) throw new Error(data?.erro ?? 'Não foi possível concluir a operação fiscal. Confira a atualização do serviço de notas.');
 return data as {status?: string};
}
