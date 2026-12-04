import { supabase } from '@/integrations/supabase/client';
import type { Row } from '@/lib/row';
export async function fiscalRpc<T = Row[]>(nome: string, args: Record<string, unknown>): Promise<T> {
 const {data,error} = await (supabase.rpc as any)(nome,args);
 if(error) throw new Error(/Could not find the function|schema cache/i.test(error.message) && error.message.includes(nome) ? 'Instale o SQL de Notas por Contas a Receber antes de continuar.' : error.message);
 return data as T;
}
export async function acaoFiscal(acao: string,id: string,empresaId: string,motivo: string|null = null) {
 const {data,error} = await supabase.functions.invoke('notas-fiscais',{body:{acao,id,empresa_id:empresaId,motivo}});
 if(data?.erro) throw new Error(String(data.erro));
 if(error){
  let msg='';
  try{
   const res=(error as {context?:Response}).context;
   if(res){const txt=await res.text();try{const j=JSON.parse(txt) as Record<string,unknown>;msg=String(j['erro']??j['mensagem']??j['message']??j['error']??'');}catch{msg=txt.slice(0,400);}}
  }catch{/* mantém a mensagem padrão */}
  if(!msg && /FunctionsFetchError|Failed to send/i.test(String(error.message))) msg='O serviço de notas não respondeu. Confira se a função notas-fiscais está publicada no Supabase.';
  throw new Error(msg || `Serviço de notas: ${error.message}`);
 }
 return data as {status?: string};
}
