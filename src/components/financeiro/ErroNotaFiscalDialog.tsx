import { useState } from 'react';
import { BookOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { interpretarErroFiscal } from '@/lib/fiscal-erros';

export function ErroNotaFiscalDialog({ erro, onClose }: { erro: string; onClose: () => void }) {
  const [interpretar, setInterpretar] = useState(false);
  const interpretacao = interpretarErroFiscal(erro);
  return <Dialog open onOpenChange={aberto => { if (!aberto) onClose(); }}>
    <DialogContent className="flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl flex-col">
      <DialogHeader className="pr-6"><DialogTitle>Motivo do erro na nota</DialogTitle><DialogDescription>Consulte a mensagem e a orientação antes de tentar emitir novamente.</DialogDescription></DialogHeader>
      <div className="min-h-0 space-y-4 overflow-y-auto text-sm">
        <p className="whitespace-pre-wrap break-words rounded border bg-muted/40 p-3">{erro.trim() || 'O serviço fiscal não devolveu detalhes. Consulte o status no Focus NFe antes de reenviar.'}</p>
        {interpretar && <section aria-label="Interpretação do erro fiscal" aria-live="polite" className="space-y-3">
          <h3 className="font-semibold">{interpretacao.titulo}</h3>
          <p>{interpretacao.explicacao}</p>
          <h4 className="font-semibold">Como proceder</h4>
          <ol className="list-decimal space-y-2 pl-5">{interpretacao.passos.map(passo => <li key={passo}>{passo}</li>)}</ol>
          <p className="text-muted-foreground">Orientação baseada na mensagem, sem consultar a nota anterior ou o cadastro real. Interpretar não altera dados nem reenvia a nota.</p>
        </section>}
      </div>
      <DialogFooter className="shrink-0 gap-2 sm:space-x-0">
        {!interpretar && <Button variant="outline" onClick={() => setInterpretar(true)}><BookOpen className="h-4 w-4" />Interpretar erro</Button>}
        <Button onClick={onClose}>Entendi</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
