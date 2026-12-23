import { consultaPorProcedure } from "@/lib/consulta-rpc";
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
import { notasDoTitulo, RateioDivergente } from '@/lib/notas-titulo';
import { formatBRL, formatDate } from '@/lib/orcamentos';
import type { Row } from '@/lib/row';
import { supabase } from '@/integrations/supabase/client';
import { planoFiscalParcelas } from '@/lib/titulo-fiscal';
import { useAmbienteFiscal } from '@/hooks/useAmbienteFiscal';
import { AmbienteFiscalAviso } from './AmbienteFiscalAviso';
import { rotuloAmbienteFiscal } from '@/lib/fiscal-ambiente';

type Previa = RascunhoNota & { rotulo: string; titulo_id?: string; orcamento_id?: string; competencia: string|null; recorrente: boolean; discriminacao: string };
type Pulado = {id:string; cliente:string; descricao:string; vencimento:string; valor:number|null; soma:number|null; diferenca:number|null; motivo:string};
type Contexto = {origem: Row; linhas: Row[]; catalogo: Row[]; fiscal_config: Row};
export function GerarNotasDialog({empresaId,titulos=[],nomeParceiro,onClose,onSaved}: {empresaId:string; titulos?:Row[]; nomeParceiro?:(id:unknown)=>string; onClose:()=>void;onSaved:()=>void}) {
 const perms=usePagePermissions('/notas_fiscais'); const qc=useQueryClient();
 const ambienteFiscal=useAmbienteFiscal(empresaId);
 const [origem,setOrigem]=useState(titulos.length?'titulo':'oferta'); const [id,setId]=useState('');
 const [busca,setBusca]=useState(''); const [consulta,setConsulta]=useState<string|null>(null);
 const [tipo,setTipo]=useState<TipoNota>('nfse'); const [rec,setRec]=useState(false); const [mes,setMes]=useState(new Date().toISOString().slice(0,7)); const [compMes,setCompMes]=useState('');
 const [previa,setPrevia]=useState<Previa[]>([]); const [busy,setBusy]=useState(false); const [erro,setErro]=useState('');
 const [pulados,setPulados]=useState<Pulado[]>([]);
 const [ofertasIntegrais,setOfertasIntegrais]=useState<string[]>([]);
 const {data:opcoes=[],isFetching}=useQuery({queryKey:['fiscal-origens',empresaId,origem,consulta,mes],enabled:consulta!==null && !titulos.length,
 queryFn:()=>fiscalRpc('fn_fiscal_origens',{p_empresa_id:empresaId,p_origem:origem,p_busca:consulta??'',p_de:origem==='titulo'?`${mes}-01`:null,p_ate:origem==='titulo'?new Date(Number(mes.slice(0,4)),Number(mes.slice(5,7)),0).toISOString().slice(0,10):null})});
 const limpar=()=>{setPrevia([]);setErro('');setPulados([]);setOfertasIntegrais([]);};
 const preparar=async()=>{
 setBusy(true);setErro('');setPrevia([]);setPulados([]);setOfertasIntegrais([]);
 try {
 const out:Previa[]=[]; const skip:Pulado[]=[]; const integrais=new Set<string>();
 const ids=titulos.length? [...new Set(titulos.map(t=>String(t['id'])))]:[id];
 for(const origemId of ids) {
 const ctx=await fiscalRpc<Contexto>('fn_fiscal_contexto',{p_empresa_id:empresaId,p_origem:origem,p_id:origemId});
 const tSel=titulos.find(x=>String(x['id'])===origemId);
 const ofertaId=String(ctx.origem['origem_id']??'');
 const categoria=String(tSel?.['categoria']??'');
 if(origem==='titulo'&&ctx.origem['origem_tipo']==='oferta'&&ofertaId&&categoria!=='Mensalidade de contrato'&&!/mensalidade/i.test(String(ctx.origem['descricao']??''))){
 // Venda pontual parcelada: a nota sai integral pela venda; as parcelas ficam só com boleto.
 if(integrais.has(`${ofertaId}:${String(ctx.origem['parceiro_id']??'')}`))continue;
 integrais.add(`${ofertaId}:${String(ctx.origem['parceiro_id']??'')}`);
 const oc=await fiscalRpc<Contexto>('fn_fiscal_contexto',{p_empresa_id:empresaId,p_origem:'oferta',p_id:ofertaId});
 const ocat=new Map(oc.catalogo.map(i=>[String(i['id']),i]));
 const nv=notasDaOferta(oc.origem,oc.linhas,ocat,false).filter(n=>String(n.parceiro_id??'')===String(ctx.origem['parceiro_id']??''));
 for(const n of nv){
 if(n.tipo==='nfse') for(const item of n.itens) item.lc116 ||= String(oc.fiscal_config['item_lista_servico']??'') || undefined;
 out.push({...n,rotulo:`Venda integral — Oferta ${String(oc.origem['numero']??'')} · ${formatBRL(n.valor)}`,orcamento_id:ofertaId,competencia:null,recorrente:false,discriminacao:n.itens.map(i=>i.descricao).join('; ')});
 }
 continue;
 }
 const cat=new Map(ctx.catalogo.map(i=>[String(i['id']),i]));
 let notas:RascunhoNota[];
 try { notas=origem==='titulo'?notasDoTitulo(ctx.origem,ctx.linhas,cat,tipo):notasDaOferta(ctx.origem,ctx.linhas,cat,rec); }
 catch(e){
 if(origem!=='titulo'||ids.length<2) throw e;
 const t=titulos.find(x=>String(x['id'])===origemId)??ctx.origem; const r=e instanceof RateioDivergente?e:null;
 skip.push({id:origemId,cliente:nomeParceiro?.(t['parceiro_id'])??'',descricao:String(ctx.origem['descricao']??t['descricao']??''),vencimento:String(ctx.origem['vencimento']??t['vencimento']??''),valor:r?r.valorTitulo:null,soma:r?r.somaItens:null,diferenca:r?r.diferenca:null,motivo:r?'Rateio não fecha com o valor do título':(e as Error).message});
 continue;
 }
 for(const n of notas) {
 if(n.tipo==='nfse') for(const item of n.itens) item.lc116 ||= String(ctx.fiscal_config['item_lista_servico']??'') || undefined;
 out.push({...n,rotulo:`${String(ctx.origem['descricao']??ctx.origem['numero']??n.itens.map(i=>i.descricao).join('; '))} · ${formatBRL(n.valor)}`,...(origem==='titulo'?{titulo_id:origemId}:{orcamento_id:origemId}),competencia:origem==='titulo'?(compMes?`${compMes}-01`:String(ctx.origem['vencimento']??'').slice(0,10)||null):rec?`${mes}-01`:null,recorrente:origem==='oferta'&&rec,discriminacao:n.itens.map(i=>i.descricao).join('; ')});
 }
 }
 setPulados(skip); setOfertasIntegrais([...integrais].map(k=>k.split(':')[0]!));
 if(!out.length) throw new Error(skip.length?'Nenhum título válido: todos precisam de revisão (veja a lista abaixo).':'Nenhum item faturável nesta origem.');
 setPrevia(out);
 }catch(e){setErro((e as Error).message);}finally{setBusy(false);}
 };
 const salvar=async(emitir:boolean)=>{
 if(!previa.length || busy || !perms.canCreate || (emitir&&!perms.canUpdate))return;
 if(emitir){
 try {
 const ambiente=await ambienteFiscal.confirmar();
 if(!await confirmar({title:`Emitir notas fiscais em ${ambiente==='producao'?'Produção':'Homologação'}?`,description:`${previa.length} nota(s), total ${formatBRL(previa.reduce((s,n)=>s+n.valor,0))}. Ambiente: ${rotuloAmbienteFiscal(ambiente)}. Boletos não serão reemitidos. A fila continua ao navegar, mas mantenha o aplicativo aberto. A autorização depende da prefeitura/SEFAZ.`}))return;
 }catch(e){setErro((e as Error).message);return;}
 }
 setBusy(true);setErro('');
 try{
 const criadas=await fiscalRpc<{id:string;existente:boolean;status:string}[]>('fn_fiscal_rascunhos',{p_empresa_id:empresaId,p_notas:previa.map(n=>({...n,discriminacao:n.itens.map(i=>i.descricao).join('; ')}))});
 configurarFilaFiscal(qc);
 const enfileiradas=emitir?filaFiscal.enfileirar(empresaId,criadas.map((n,i)=>({...n,rotulo:previa[i]?.rotulo??`Nota ${n.id.slice(0,8)}`}))):0;
 let travadas=0;
 const ofertas=origem==='oferta'?(!rec&&id?[id]:[]):[...new Set(ofertasIntegrais)];
 if(ofertas.length){
 // Nota integral da venda: as parcelas pontuais viram só boleto ("Não emitir nota fiscal").
 const {data:tits}=await consultaPorProcedure(supabase, 'financeiro_titulos', () => supabase.from('financeiro_titulos')).select('id,tipo,status,categoria,nao_emitir_nf,vencimento,parceiro_id,origem_id').eq('origem_tipo','oferta').in('origem_id',ofertas);
 // Todas as parcelas recebem o valor integral das notas; só a 1ª fica "com nota", as demais só boleto.
 for(const p of planoFiscalParcelas((tits??[]) as Row[],previa.map(n=>({tipo:n.tipo,valor:n.valor,parceiro_id:String(n.parceiro_id??''),orcamento_id:String(n.orcamento_id??'')})))){
 const {error}=await supabase.from('financeiro_titulos').update(p.campos as never).eq('id',p.id); if(!error&&p.campos.nao_emitir_nf)travadas++;
 }
 }
 await invalidarFiscal(qc);await qc.invalidateQueries({queryKey:['financeiro_titulos']});onSaved();
 toast.success(`${criadas.filter(n=>!n.existente).length} rascunho(s) criado(s); ${criadas.filter(n=>n.existente).length} já existente(s).${emitir?` ${enfileiradas} adicionado(s) à fila fiscal.`:''}${travadas?` ${travadas} parcela(s) da venda ficam só com boleto.`:''}`);
 onClose();
 }catch(e){setErro((e as Error).message);}finally{setBusy(false);}
 };
 return <Sheet open onOpenChange={o=>{if(!o&&!busy)onClose();}}><SheetContent className="w-full lg:w-[60vw] sm:max-w-none flex flex-col h-full"><SheetHeader><SheetTitle>Gerar notas fiscais{titulos.length?` — ${titulos.length} título(s)`:''}</SheetTitle></SheetHeader>
 <AmbienteFiscalAviso ambiente={ambienteFiscal.ambiente} carregando={ambienteFiscal.carregando} atualizar={ambienteFiscal.atualizar}/>
 <div className="space-y-4 flex-1 overflow-y-auto min-h-0">
 {!titulos.length&&<><Label>Origem</Label><SearchSelect value={origem} onChange={v=>{setOrigem(v);setId('');setConsulta(null);limpar();}} options={[{value:'titulo',label:'Contas a Receber'},{value:'oferta',label:'Oferta'}]}/>
 <div className="flex gap-2"><Input aria-label="Buscar origem fiscal" value={busca} placeholder="Nome, CPF/CNPJ ou descrição" onChange={e=>setBusca(e.target.value)}/><Button variant="outline" disabled={isFetching} onClick={()=>setConsulta(busca)}><Search className="h-4 w-4"/>Processar</Button></div>
 <SearchSelect value={id} onChange={v=>{setId(v);limpar();}} placeholder={isFetching?'Carregando…':'Selecione a origem'} options={opcoes.map(o=>({value:String(o['id']),label:String(o['descricao'])}))}/></>}
 {origem==='titulo'&&<div className="space-y-2"><Label>Natureza dos itens sem classificação</Label><SearchSelect value={tipo} onChange={v=>{setTipo(v as TipoNota);limpar();}} options={[{value:'nfe',label:'Produto — NF-e'},{value:'nfse',label:'Serviço — NFS-e'}]}/></div>}
 {origem==='oferta'&&<div className="flex items-center justify-between"><Label>Faturar mensalidade (recorrência)</Label><Switch checked={rec} onCheckedChange={v=>{setRec(v);limpar();}}/></div>}
 {origem==='titulo'&&<div><Label>Competência da nota</Label><Input type="month" value={compMes} onChange={e=>{setCompMes(e.target.value);limpar();}}/><p className="text-muted-foreground text-xs">Vazio = mês do vencimento de cada título.</p></div>}
 {(rec||(!titulos.length&&origem==='titulo'))&&<div><Label>Competência / mês</Label><Input type="month" value={mes} onChange={e=>{setMes(e.target.value);limpar();}}/></div>}
 <Button variant="outline" disabled={busy||(!titulos.length&&!id)} onClick={()=>void preparar()}>{busy?<Loader2 className="h-4 w-4 animate-spin"/>:<Search className="h-4 w-4"/>}Gerar prévia</Button>
 {ofertasIntegrais.length>0&&<p className="rounded-md border border-primary/30 bg-primary/5 p-2 text-xs">Venda parcelada: a nota sai com o valor integral dos produtos e serviços. As demais parcelas ficam só com boleto.</p>}
 {erro&&<p role="alert" className="text-destructive text-sm">{erro}</p>}
 {pulados.length>0&&<div role="alert" className="rounded-md border border-warning bg-warning/10 p-3 space-y-2"><p className="text-sm font-semibold">{pulados.length} título(s) fora do lote — revise o rateio destes e gere depois. Os demais seguem normalmente.</p>
 <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr className="text-left text-muted-foreground"><th className="p-1">Cliente / descrição</th><th className="p-1">Vencimento</th><th className="p-1 text-right">Valor do título</th><th className="p-1 text-right">Soma dos itens</th><th className="p-1 text-right">Diferença</th></tr></thead>
 <tbody>{pulados.map(p=><tr key={p.id} className="border-t"><td className="p-1"><div className="font-medium">{p.cliente||'—'}</div><div className="text-muted-foreground">{p.descricao}{p.valor===null?` — ${p.motivo}`:''}</div></td><td className="p-1 whitespace-nowrap">{p.vencimento?formatDate(p.vencimento):'—'}</td><td className="p-1 text-right tabular-nums">{p.valor===null?'—':formatBRL(p.valor)}</td><td className="p-1 text-right tabular-nums">{p.soma===null?'—':formatBRL(p.soma)}</td><td className="p-1 text-right tabular-nums text-destructive">{p.diferenca===null?'—':formatBRL(p.diferenca)}</td></tr>)}</tbody></table></div></div>}
 {previa.map((n,i)=><section key={i} className="border-t pt-3 space-y-2"><div className="flex justify-between font-semibold"><span>{n.tipo==='nfe'?'NF-e':'NFS-e'} • {n.itens.length} item(ns)</span><span>{formatBRL(n.valor)}</span></div>
 {n.itens.map((item,j)=><div key={j} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_100px_100px]"><div className="min-w-0 flex items-center gap-2">{item.codigo_produto&&<span aria-label={`Código do cadastro ${i+1}-${j+1}`} className="shrink-0 rounded-md border bg-muted px-2 py-2 text-xs font-medium">{item.codigo_produto}</span>}<Input className="min-w-0" aria-label={`Descrição ${i+1}-${j+1}`} value={item.descricao} onChange={e=>setPrevia(p=>p.map((a,k)=>k!==i?a:{...a,itens:a.itens.map((b,l)=>l!==j?b:{...b,descricao:e.target.value})}))}/></div>
 {n.tipo==='nfe'?<><Input aria-label={`NCM ${i+1}-${j+1}`} placeholder="NCM" value={item.ncm??''} onChange={e=>setPrevia(p=>p.map((a,k)=>k!==i?a:{...a,itens:a.itens.map((b,l)=>l!==j?b:{...b,ncm:e.target.value})}))}/><Input aria-label={`CFOP ${i+1}-${j+1}`} placeholder="CFOP" value={item.cfop??''} onChange={e=>setPrevia(p=>p.map((a,k)=>k!==i?a:{...a,itens:a.itens.map((b,l)=>l!==j?b:{...b,cfop:e.target.value})}))}/></>:<span className="text-sm tabular-nums self-center">{formatBRL(item.total)}</span>}</div>)}</section>)}
 </div><SheetFooter className="shrink-0 border-t pt-4"><Button variant="outline" disabled={busy} onClick={onClose}>Cancelar</Button><Button variant="outline" disabled={busy||!previa.length||!perms.canCreate} onClick={()=>void salvar(false)}>Salvar rascunhos</Button><Button disabled={busy||!previa.length||!perms.canCreate||!perms.canUpdate||!ambienteFiscal.ambiente||ambienteFiscal.carregando} onClick={()=>void salvar(true)}><Send className="h-4 w-4"/>Emitir notas</Button></SheetFooter></SheetContent></Sheet>;
}
