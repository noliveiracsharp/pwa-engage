import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Loader2, Search, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { SearchSelect } from '@/components/data-table/SearchSelect';
import { usePagePermissions } from '@/hooks/usePagePermissions';
import { confirmar } from '@/components/layout/DialogoGlobal';
import { fiscalRpc } from '@/lib/fiscal-api';
import { invalidarFiscal } from '@/lib/fiscal-cache';
import { configurarFilaFiscal, filaFiscal } from '@/lib/fiscal-fila';
import { notasDaOferta, type RascunhoNota, type TipoNota } from '@/lib/notas-fiscais';
import { notasDoTitulo } from '@/lib/notas-titulo';
import { formatBRL } from '@/lib/orcamentos';
import type { Row } from '@/lib/row';

type Previa = RascunhoNota & { rotulo: string; titulo_id?: string; orcamento_id?: string; competencia: string|null; recorrente: boolean; discriminacao: string };
type Contexto = {origem: Row; linhas: Row[]; catalogo: Row[]; fiscal_config: Row};
export function GerarNotasDialog({empresaId,titulos=[],onClose,onSaved}: {empresaId:string; titulos?:Row[]; onClose:()=>void;onSaved:()=>void}) {
 const perms=usePagePermissions('/notas_fiscais'); const qc=useQueryClient();
 const [origem,setOrigem]=useState(titulos.length?'titulo':'oferta'); const [id,setId]=useState('');
 const [busca,setBusca]=useState(''); const [consulta,setConsulta]=useState<string|null>(null);
 const [tipo,setTipo]=useState<TipoNota>('nfse'); const [rec,setRec]=useState(false); const [mes,setMes]=useState(new Date().toISOString().slice(0,7));
 const [previa,setPrevia]=useState<Previa[]>([]); const [busy,setBusy]=useState(false); const [erro,setErro]=useState('');
 const {data:opcoes=[],isFetching}=useQuery({queryKey:['fiscal-origens',empresaId,origem,consulta,mes],enabled:consulta!==null && !titulos.length,
 queryFn:()=>fiscalRpc('fn_fiscal_origens',{p_empresa_id:empresaId,p_origem:origem,p_busca:consulta??'',p_de:origem==='titulo'?`${mes}-01`:null,p_ate:origem==='titulo'?new Date(Number(mes.slice(0,4)),Number(mes.slice(5,7)),0).toISOString().slice(0,10):null})});
 const limpar=()=>{setPrevia([]);setErro('');};
 const preparar=async()=>{
 setBusy(true);setErro('');setPrevia([]);
 try {
 const out:Previa[]=[];
 const ids=titulos.length? [...new Set(titulos.map(t=>String(t['id'])))]:[id];
 for(const origemId of ids) {
 const ctx=await fiscalRpc<Contexto>('fn_fiscal_contexto',{p_empresa_id:empresaId,p_origem:origem,p_id:origemId});
 const cat=new Map(ctx.catalogo.map(i=>[String(i['id']),i]));
 const notas=origem==='titulo'?notasDoTitulo(ctx.origem,ctx.linhas,cat,tipo):notasDaOferta(ctx.origem,ctx.linhas,cat,rec);
 for(const n of notas) {
 if(n.tipo==='nfse') for(const item of n.itens) item.lc116 ||= String(ctx.fiscal_config['item_lista_servico']??'') || undefined;
 out.push({...n,rotulo:`${String(ctx.origem['descricao']??ctx.origem['numero']??n.itens.map(i=>i.descricao).join('; '))} · ${formatBRL(n.valor)}`,...(origem==='titulo'?{titulo_id:origemId}:{orcamento_id:origemId}),competencia:origem==='titulo'?String(ctx.origem['data_competencia']??ctx.origem['vencimento']??'').slice(0,10)||null:rec?`${mes}-01`:null,recorrente:origem==='oferta'&&rec,discriminacao:n.itens.map(i=>i.descricao).join('; ')});
 }
 }
 if(!out.length) throw new Error('Nenhum item faturável nesta origem.');
 setPrevia(out);
 }catch(e){setErro((e as Error).message);}finally{setBusy(false);}
 };
 const salvar=async(emitir:boolean)=>{
 if(!previa.length || busy || !perms.canCreate || (emitir&&!perms.canUpdate))return;
 if(emitir && !await confirmar({title:'Emitir notas fiscais?',description:`${previa.length} nota(s), total ${formatBRL(previa.reduce((s,n)=>s+n.valor,0))}, no ambiente fiscal ativo. Boletos não serão reemitidos. A fila continua ao navegar, mas mantenha o aplicativo aberto. A autorização depende da prefeitura/SEFAZ.`}))return;
 setBusy(true);setErro('');
 try{
 const criadas=await fiscalRpc<{id:string;existente:boolean;status:string}[]>('fn_fiscal_rascunhos',{p_empresa_id:empresaId,p_notas:previa});
 configurarFilaFiscal(qc);
 const enfileiradas=emitir?filaFiscal.enfileirar(empresaId,criadas.map((n,i)=>({...n,rotulo:previa[i]?.rotulo??`Nota ${n.id.slice(0,8)}`}))):0;
 await invalidarFiscal(qc);onSaved();
 toast.success(`${criadas.filter(n=>!n.existente).length} rascunho(s) criado(s); ${criadas.filter(n=>n.existente).length} já existente(s).${emitir?` ${enfileiradas} adicionado(s) à fila fiscal.`:''}`);
 onClose();
 }catch(e){setErro((e as Error).message);}finally{setBusy(false);}
 };
 return <Sheet open onOpenChange={o=>{if(!o&&!busy)onClose();}}><SheetContent className="w-full lg:w-[60vw] sm:max-w-none flex flex-col h-full"><SheetHeader><SheetTitle>Gerar notas fiscais{titulos.length?` — ${titulos.length} título(s)`:''}</SheetTitle></SheetHeader>
 <div className="space-y-4 flex-1 overflow-y-auto min-h-0">
 {!titulos.length&&<><Label>Origem</Label><SearchSelect value={origem} onChange={v=>{setOrigem(v);setId('');setConsulta(null);limpar();}} options={[{value:'titulo',label:'Contas a Receber'},{value:'oferta',label:'Oferta'}]}/>
 <div className="flex gap-2"><Input aria-label="Buscar origem fiscal" value={busca} placeholder="Nome, CPF/CNPJ ou descrição" onChange={e=>setBusca(e.target.value)}/><Button variant="outline" disabled={isFetching} onClick={()=>setConsulta(busca)}><Search className="h-4 w-4"/>Processar</Button></div>
 <SearchSelect value={id} onChange={v=>{setId(v);limpar();}} placeholder={isFetching?'Carregando…':'Selecione a origem'} options={opcoes.map(o=>({value:String(o['id']),label:String(o['descricao'])}))}/></>}
 {origem==='titulo'&&<div className="space-y-2"><Label>Natureza dos itens sem classificação</Label><SearchSelect value={tipo} onChange={v=>{setTipo(v as TipoNota);limpar();}} options={[{value:'nfe',label:'Produto — NF-e'},{value:'nfse',label:'Serviço — NFS-e'}]}/></div>}
 {origem==='oferta'&&<div className="flex items-center justify-between"><Label>Faturar mensalidade (recorrência)</Label><Switch checked={rec} onCheckedChange={v=>{setRec(v);limpar();}}/></div>}
 {(rec||(!titulos.length&&origem==='titulo'))&&<div><Label>Competência / mês</Label><Input type="month" value={mes} onChange={e=>{setMes(e.target.value);limpar();}}/></div>}
 <Button variant="outline" disabled={busy||(!titulos.length&&!id)} onClick={()=>void preparar()}>{busy?<Loader2 className="h-4 w-4 animate-spin"/>:<Search className="h-4 w-4"/>}Gerar prévia</Button>
 {erro&&<p role="alert" className="text-destructive text-sm">{erro}</p>}
 {previa.map((n,i)=><section key={i} className="border-t pt-3 space-y-2"><div className="flex justify-between font-semibold"><span>{n.tipo==='nfe'?'NF-e':'NFS-e'} • {n.itens.length} item(ns)</span><span>{formatBRL(n.valor)}</span></div>
 {n.itens.map((item,j)=><div key={j} className="grid gap-2 sm:grid-cols-[1fr_100px_100px]"><Input aria-label={`Descrição ${i+1}-${j+1}`} value={item.descricao} onChange={e=>setPrevia(p=>p.map((a,k)=>k!==i?a:{...a,itens:a.itens.map((b,l)=>l!==j?b:{...b,descricao:e.target.value})}))}/>
 {n.tipo==='nfe'?<><Input aria-label={`NCM ${i+1}-${j+1}`} placeholder="NCM" value={item.ncm??''} onChange={e=>setPrevia(p=>p.map((a,k)=>k!==i?a:{...a,itens:a.itens.map((b,l)=>l!==j?b:{...b,ncm:e.target.value})}))}/><Input aria-label={`CFOP ${i+1}-${j+1}`} placeholder="CFOP" value={item.cfop??''} onChange={e=>setPrevia(p=>p.map((a,k)=>k!==i?a:{...a,itens:a.itens.map((b,l)=>l!==j?b:{...b,cfop:e.target.value})}))}/></>:<span className="text-sm tabular-nums self-center">{formatBRL(item.total)}</span>}</div>)}</section>)}
 </div><SheetFooter className="shrink-0 border-t pt-4"><Button variant="outline" disabled={busy} onClick={onClose}>Cancelar</Button><Button variant="outline" disabled={busy||!previa.length||!perms.canCreate} onClick={()=>void salvar(false)}>Salvar rascunhos</Button><Button disabled={busy||!previa.length||!perms.canCreate||!perms.canUpdate} onClick={()=>void salvar(true)}><Send className="h-4 w-4"/>Emitir notas</Button></SheetFooter></SheetContent></Sheet>;
}
