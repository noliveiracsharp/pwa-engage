import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Layers, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { supabase } from "@/integrations/supabase/client";
import { lotesSegundoPlano, useLotesSegundoPlano, type LoteSegundoPlano } from "@/lib/lote-segundo-plano";

function Lote({ l }: { l: LoteSegundoPlano }) {
  const [aberto, setAberto] = useState(true);
  const ok = l.log.filter((x) => x.ok).length;
  useEffect(() => {
    if (l.rodando) return;
    const falhas = l.total - ok;
    if (falhas) toast.warning(`${l.titulo}: ${ok} com sucesso, ${falhas} com falha.`); else toast.success(`${l.titulo}: ${ok} concluída(s).`);
  }, [l.rodando]); // eslint-disable-line react-hooks/exhaustive-deps
  return <section aria-label={l.titulo} className="rounded-lg border bg-popover text-popover-foreground shadow-lg">
    <div className="flex items-center gap-2 border-b p-3">
      <Layers className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{l.titulo}</span>
      <Button variant="ghost" size="icon" aria-label={aberto ? "Minimizar" : "Expandir"} onClick={() => setAberto((v) => !v)}>{aberto ? <ChevronDown /> : <ChevronUp />}</Button>
      {!l.rodando && <Button variant="ghost" size="icon" aria-label="Fechar painel" onClick={() => lotesSegundoPlano.dispensar(l.id)}><X /></Button>}
    </div>
    <div className="space-y-2 p-3" aria-live="polite">
      <p className="text-xs">{l.rodando ? `Processando ${l.feitos} de ${l.total}…` : `Concluído: ${ok} com sucesso, ${l.total - ok} com falha.`}</p>
      <Progress aria-label="Progresso do lote" value={(l.feitos / Math.max(1, l.total)) * 100} />
    </div>
    {aberto && <ol className="max-h-56 overflow-y-auto border-t text-xs">
      {l.log.map((x, i) => <li key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 border-b px-3 py-1.5 last:border-0">
        <span className="min-w-0 truncate" title={x.nome}>{x.nome}</span>
        <span className={x.ok ? "text-success" : "text-destructive"}>{x.mensagem ?? (x.ok ? "OK" : "Falha")}</span>
      </li>)}
    </ol>}
  </section>;
}

/** Floating panel for background bulk actions; stays mounted across pages. */
export function PainelLotes() {
  const lotes = useLotesSegundoPlano();
  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((e) => { if (e === "SIGNED_OUT") lotesSegundoPlano.reset(); });
    const saindo = (e: BeforeUnloadEvent) => { if (lotesSegundoPlano.ativo()) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", saindo);
    return () => { sub.subscription.unsubscribe(); window.removeEventListener("beforeunload", saindo); };
  }, []);
  if (!lotes.length) return null;
  return <aside aria-label="Ações em lote em andamento" className="fixed bottom-4 right-4 z-[80] flex max-h-[70vh] w-[calc(100%-2rem)] max-w-sm flex-col gap-2 overflow-y-auto lg:right-[26rem]">
    {lotes.map((l) => <Lote key={l.id} l={l} />)}
  </aside>;
}
