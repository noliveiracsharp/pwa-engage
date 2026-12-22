import { useQuery } from '@tanstack/react-query';
import { FilterSelect } from '@/components/data-table/FilterField';
import { Button } from '@/components/ui/button';
import { FILTROS_INATIVIDADE, lerCrmPlanner, type FiltroInatividade } from '@/lib/crm-planner';
export type ResultadoInatividade = { chave: string; ids: Set<string> };
export function FiltroLeadsInativos({ empresaId, filtro, aplicado, onFiltro, onResultado }: { empresaId: string; filtro: FiltroInatividade; aplicado: boolean; onFiltro: (v: string) => void; onResultado: (r: ResultadoInatividade) => void }) {
  const chave = `${empresaId}:${filtro}`;
  const q = useQuery({ queryKey: ['crm-leads-inativos', empresaId, filtro], enabled: false, retry: false,
    queryFn: () => lerCrmPlanner<{ leads: { id: string; ultimo_contato: string | null }[]; limitado: boolean }>('fn_crm_leads_inativos', { p_empresa_id: empresaId, p_dias: filtro === '30' || filtro === '60' ? Number(filtro) : null, p_nunca: filtro === 'nunca' }) });
  const processar = async () => {
    const r = await q.refetch();
    if (r.data && !r.error && !r.data.limitado) onResultado({ chave, ids: new Set(r.data.leads.map((l) => l.id)) });
  };
  return <div className="flex min-w-0 flex-col gap-1"><div className="flex flex-wrap items-end gap-2"><FilterSelect label="Contato do lead" value={filtro} onChange={onFiltro} options={FILTROS_INATIVIDADE}/>{filtro !== 'todos' && <Button type="button" className="min-h-11" onClick={() => void processar()} disabled={q.isFetching}>{q.isFetching ? 'Consultando…' : 'Processar'}</Button>}</div>
    {filtro !== 'todos' && <p className="max-w-80 text-xs text-muted-foreground">{aplicado ? "Filtro aplicado. Clique em Processar para atualizar." : "Filtro ainda não aplicado. Clique em Processar."} Conta ligação, visita, reunião, WhatsApp ou e-mail registrados no CRM; notas internas não contam. “Nunca” é separado de 30/60 dias.</p>}
    {q.error && <p role="alert" className="max-w-80 text-xs text-destructive">{q.error.message}</p>}{q.data?.limitado && <p role="alert" className="max-w-80 text-xs text-destructive">A consulta excedeu 2.000 leads e não foi aplicada. Nenhum resultado parcial foi usado.</p>}
  </div>;
}
