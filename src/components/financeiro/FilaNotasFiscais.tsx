import { useEffect, useRef, useState } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, ListOrdered, Pause, Play, RefreshCw, Send, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { configurarFilaFiscal, filaFiscal, useFilaFiscal } from '@/lib/fiscal-fila';
import { supabase } from '@/integrations/supabase/client';
import { confirmar } from '@/components/layout/DialogoGlobal';
import type { EstadoFiscal, ItemFiscal } from '@/lib/fiscal-fila-motor';
import { fiscalRpc } from '@/lib/fiscal-api';
import { DocumentosNotaFiscal } from './DocumentosNotaFiscal';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { consultarAmbienteFiscal } from '@/hooks/useAmbienteFiscal';
import { ErroNotaFiscalDialog } from './ErroNotaFiscalDialog';
import { rotuloAmbienteFiscal } from '@/lib/fiscal-ambiente';

const rotulos: Record<EstadoFiscal, string> = { fila: 'Na fila', enviando: 'Enviando', processando: 'Aguardando autorização', autorizada: 'Autorizada', erro: 'Rejeitada', aguardando: 'Verificar status', cancelada: 'Retirada da fila' };

export function FilaNotasFiscais() {
  const qc = useQueryClient();
  const itens = useFilaFiscal();
  const [erroFiscal, setErroFiscal] = useState<ItemFiscal | null>(null);
  const [minimizada, setMinimizada] = useState(false);
  const estavaAtiva = useRef(false);
  const ativa = filaFiscal.ativa();
  const autorizadas = itens.filter(n => n.estado === 'autorizada').length;
  const pendentes = itens.filter(n => ['fila', 'enviando', 'processando'].includes(n.estado)).length;
  const verificar = itens.filter(n => ['erro', 'aguardando'].includes(n.estado)).length;
  const empresas = [...new Set(itens.map(n => n.empresaId))];
  const documentos = useQueries({ queries: empresas.map(empresaId => ({
    queryKey: ['fiscal-notas', empresaId],
    queryFn: () => fiscalRpc('fn_fiscal_notas', { p_empresa_id: empresaId }),
    staleTime: 30_000,
  })) });
  useEffect(() => {
    configurarFilaFiscal(qc);
    const { data: sub } = supabase.auth.onAuthStateChange(event => { if (event === 'SIGNED_OUT') filaFiscal.reset(); });
    const saindo = (e: BeforeUnloadEvent) => { if (filaFiscal.ativa()) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', saindo);
    return () => { sub.subscription.unsubscribe(); window.removeEventListener('beforeunload', saindo); };
  }, [qc]);
  useEffect(() => {
    if (estavaAtiva.current && !ativa && itens.length) {
      if (verificar) toast.warning(`Fila fiscal: ${autorizadas} autorizada(s), ${verificar} para verificar.`);
      else toast.success(`Fila fiscal concluída: ${autorizadas} nota(s) autorizada(s).`);
    }
    estavaAtiva.current = ativa;
  }, [ativa, autorizadas, verificar, itens.length]);
  if (!itens.length) return null;
  const retirar = async () => {
    if (await confirmar({ title: 'Retirar notas pendentes da fila?', description: 'Os rascunhos serão preservados. Notas já transmitidas não serão canceladas.' })) filaFiscal.cancelarPendentes();
  };
  const dispensar = async (n: ItemFiscal) => {
    if (await confirmar({ title: 'Encerrar acompanhamento desta nota?', description: 'Isso não cancela nem reemite a nota. Confira sua situação em Notas Fiscais antes de excluir ou tentar emitir novamente.' })) filaFiscal.dispensar(n);
  };
  const tentar = async (n: ItemFiscal) => {
    try {
      const ambiente = await consultarAmbienteFiscal(n.empresaId);
      if (await confirmar({ title: 'Tentar emitir esta nota novamente?', description: `Ambiente: ${rotuloAmbienteFiscal(ambiente)}. A situação salva será conferida antes do envio. Notas autorizadas não serão reemitidas; notas em processamento serão apenas consultadas.` })) await filaFiscal.tentarNovamente(n);
    } catch (e) { toast.error((e as Error).message); }
  };
  return <><aside aria-label="Fila de notas fiscais" className="fixed bottom-4 right-4 z-[80] w-[calc(100%-2rem)] max-w-sm rounded-lg border bg-popover text-popover-foreground shadow-lg">
    <div className="flex items-center gap-2 border-b p-3">
      <ListOrdered className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 text-sm font-semibold">Notas fiscais · {filaFiscal.pausada() ? 'Pausada' : ativa ? 'Em andamento' : 'Concluída'}</span>
      <Button variant="ghost" size="icon" aria-label={minimizada ? 'Expandir fila fiscal' : 'Minimizar fila fiscal'} onClick={() => setMinimizada(v => !v)}>{minimizada ? <ChevronUp /> : <ChevronDown />}</Button>
    </div>
    <div className="space-y-2 p-3" aria-live="polite">
      <p className="text-xs">{autorizadas} autorizada(s) · {pendentes} pendente(s) · {verificar} para verificar</p>
      <Progress aria-label="Progresso da fila fiscal" value={100 * (itens.length - pendentes) / itens.length} />
    </div>
    {!minimizada && <>
      <ol className="max-h-56 overflow-y-auto border-t">
        {[...itens].sort((a,b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR')).map(n => {
          const nota = documentos[empresas.indexOf(n.empresaId)]?.data?.find(row => String(row['id']) === n.id);
          return <li key={`${n.empresaId}:${n.id}`} className="space-y-1 border-b px-3 py-2 text-xs last:border-0">
            <div className="flex flex-wrap items-center gap-2"><span className="min-w-0 basis-full break-words font-medium">{n.rotulo}</span><span className="mr-auto text-muted-foreground">{rotulos[n.estado]}</span>
              {n.estado === 'aguardando' && <Button variant="ghost" size="icon" aria-label="Consultar nota sem reenviar" onClick={() => filaFiscal.consultar(n)}><RefreshCw /></Button>}
              {['aguardando', 'erro'].includes(n.estado) && <TooltipProvider delayDuration={200}><Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon" aria-label="Tentar emitir novamente" onClick={() => void tentar(n)}><Send /></Button></TooltipTrigger><TooltipContent>Tentar emitir novamente</TooltipContent></Tooltip></TooltipProvider>}
              {nota && <DocumentosNotaFiscal nota={nota} />}
              {n.estado === 'aguardando' && <Button variant="ghost" size="icon" aria-label="Encerrar acompanhamento da nota" onClick={() => void dispensar(n)}><X /></Button>}
            </div>
            {n.erro && <><p className="break-words text-destructive">{n.erro}</p><Button variant="outline" size="sm" onClick={() => setErroFiscal(n)}>Interpretar erro</Button></>}
          </li>;
        })}
      </ol>
      <div className="flex items-center justify-end gap-2 border-t p-2">
        {ativa && <Button variant="ghost" size="icon" aria-label={filaFiscal.pausada() ? 'Retomar fila fiscal' : 'Pausar fila fiscal'} onClick={() => filaFiscal.pausar(!filaFiscal.pausada())}>{filaFiscal.pausada() ? <Play /> : <Pause />}</Button>}
        {itens.some(n => n.estado === 'fila') && <Button variant="ghost" size="icon" aria-label="Retirar notas ainda não enviadas" onClick={() => void retirar()}><X /></Button>}
        <Button variant="ghost" size="icon" aria-label="Limpar resultados concluídos" onClick={() => filaFiscal.limparConcluidas()}><Trash2 /></Button>
      </div>
    </>}
  </aside>{erroFiscal && <ErroNotaFiscalDialog key={`${erroFiscal.empresaId}:${erroFiscal.id}`} erro={erroFiscal.erro ?? ""} onClose={() => setErroFiscal(null)} />}</>;
}