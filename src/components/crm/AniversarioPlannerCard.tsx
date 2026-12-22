import { Cake, MessageCircle, Phone } from 'lucide-react';
import { type AniversarioPlanner, telefoneContato } from '@/lib/crm-planner';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
export function AniversarioPlannerCard({ evento }: { evento: AniversarioPlanner }) {
  const telefone = telefoneContato(evento.telefone);
  return <Popover><PopoverTrigger asChild><button type="button" onClick={(e) => e.stopPropagation()} className="flex min-h-11 w-full min-w-0 items-center gap-1 rounded-md border border-warning/40 bg-warning/10 px-1.5 py-1 text-left text-xs text-foreground" aria-label={`Aniversário: ${evento.nome} — ${evento.cliente}`}>
    <Cake className="h-4 w-4 shrink-0 text-warning" aria-hidden="true"/><span className="min-w-0"><b className="block truncate">Aniversário</b><span className="block truncate">{evento.nome}</span></span>
  </button></PopoverTrigger><PopoverContent onClick={(e) => e.stopPropagation()} className="z-[110] w-80 max-w-[calc(100vw-2rem)] space-y-2 break-words" align="start">
    <p className="font-semibold">Aniversário: {evento.nome}</p><p className="text-sm">{evento.cargo} — {evento.cliente}</p><p className="text-xs text-muted-foreground">{evento.dia.split('-').reverse().join('/')} • Evento anual, sem tarefa de conclusão. A mensagem automática depende da régua do CRM.</p>
    {telefone && <div className="flex flex-wrap gap-2"><a className="inline-flex min-h-11 items-center gap-1 rounded-md border px-3 text-sm" href={`https://wa.me/${telefone}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="h-4 w-4"/>WhatsApp</a><a className="inline-flex min-h-11 items-center gap-1 rounded-md border px-3 text-sm" href={`tel:+${telefone}`}><Phone className="h-4 w-4"/>Ligar</a></div>}
  </PopoverContent></Popover>;
}
