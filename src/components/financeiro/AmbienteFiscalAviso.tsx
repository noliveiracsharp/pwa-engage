import { AlertTriangle, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { rotuloAmbienteFiscal, type AmbienteFiscal } from '@/lib/fiscal-ambiente';

export function AmbienteFiscalAviso({ ambiente, carregando, atualizar }: {
  ambiente: AmbienteFiscal | null; carregando: boolean; atualizar: () => unknown;
}) {
  const Icone = carregando ? Loader2 : ambiente === 'producao' ? ShieldCheck : AlertTriangle;
  return <div role="status" aria-live="polite" className={`flex items-start gap-3 rounded-md border p-3 ${ambiente === 'producao' ? 'border-success/40 bg-success/10' : 'border-warning/40 bg-warning/10'}`}>
    <Icone aria-hidden="true" className={`mt-0.5 h-5 w-5 shrink-0 ${carregando ? 'animate-spin' : ''}`} />
    <div className="min-w-0 flex-1">
      <p className="text-sm font-semibold">Ambiente de emissão: {ambiente ? rotuloAmbienteFiscal(ambiente) : carregando ? 'Consultando…' : 'Não confirmado'}</p>
      <p className="text-xs text-muted-foreground">{ambiente === 'producao' ? 'A emissão será enviada à prefeitura/SEFAZ em Produção.' : ambiente === 'homologacao' ? 'As notas serão de teste, sem validade fiscal.' : 'Confirme o ambiente da empresa antes de emitir.'}</p>
    </div>
    <Button size="icon" variant="ghost" className="shrink-0" disabled={carregando} aria-label="Atualizar ambiente fiscal" title="Atualizar ambiente fiscal" onClick={() => void atualizar()}><RefreshCw aria-hidden="true" className="h-4 w-4" /></Button>
  </div>;
}