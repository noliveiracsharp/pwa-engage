import { useQuery } from '@tanstack/react-query';
import { fiscalRpc } from '@/lib/fiscal-api';
import { statusNota } from '@/lib/notas-fiscais';
import type { Row } from '@/lib/row';
export function useNotasTitulos(empresaId:string, ids:string[],enabled:boolean) {
 const chave=[...new Set(ids)].sort();
 return useQuery({queryKey:['fiscal-notas',empresaId,chave.join(',')],enabled:enabled&&!!empresaId&&chave.length>0,staleTime:30_000,retry:1,
 queryFn:()=>fiscalRpc('fn_fiscal_notas',{p_empresa_id:empresaId,p_titulo_ids:chave})});
}
export function NotaFiscalSelo({notas,erro,carregando,titulo}:{notas:Row[];erro:boolean;carregando:boolean;titulo:Row}) {
 if(erro)return <span className="text-destructive text-xs">NF: consulta indisponível</span>;
 if(carregando)return <span className="text-muted-foreground text-xs">NF: consultando…</span>;
 if(!notas.length && (titulo['nfe_numero'] || titulo['nfse_numero'] || titulo['nota_ref'])) return <span className="text-muted-foreground text-xs">{titulo['nfe_numero']?`NF-e #${titulo['nfe_numero']}`:titulo['nfse_numero']?`NFS-e #${titulo['nfse_numero']}`:`NFS-e: ${statusNota(titulo['nota_status']).label}`}</span>;
 if(!notas.length)return <span className="text-muted-foreground text-xs">NF: pendente</span>;
 return <div className="flex flex-wrap gap-1">{notas.map(n=><span key={String(n['id'])} title={String(n['erro']??'')} className={`rounded px-1.5 py-0.5 text-xs ${statusNota(n['status']).badge}`}>{n['tipo']==='nfe'?'NF-e':'NFS-e'} {n['numero']?`#${n['numero']}`:statusNota(n['status']).label}</span>)}</div>;
}
