import { useQuery } from "@tanstack/react-query";
import { FileSignature } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { formatDate } from "@/lib/orcamentos";

const db = supabase as unknown as { rpc: (f: string, a: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

type Contrato = { oferta_id: string; numero: string; inicio: string | null };
export type AditivoState = { tipo_instrumento: "contrato_integral" | "termo_aditivo"; contrato_origem_id: string; contrato_origem_numero: string; contrato_origem_data: string };

type Props = { clienteId: string; ofertaId: string | null; value: AditivoState; readOnly?: boolean | undefined; onChange: (p: Partial<AditivoState>) => void };

/** Upsell: marca a Oferta como Termo Aditivo e escolhe o contrato principal do cliente. */
export function TermoAditivoCampo({ clienteId, ofertaId, value, readOnly, onChange }: Props) {
  const ativo = value.tipo_instrumento === "termo_aditivo";
  const { data, isError } = useQuery({
    queryKey: ["oferta_contratos_cliente", clienteId],
    enabled: ativo && !!clienteId,
    queryFn: async (): Promise<Contrato[]> => {
      const { data, error } = await db.rpc("fn_oferta_contratos_cliente", { p_cliente_id: clienteId });
      if (error) throw error;
      return (Array.isArray(data) ? data : []) as Contrato[];
    },
  });
  const contratos = (data ?? []).filter((c) => c.oferta_id !== ofertaId);
  const opcoes = contratos
    .map((c) => ({ value: c.oferta_id, label: `Contrato #${c.numero}${c.inicio ? ` — início ${formatDate(c.inicio)}` : ""}` }))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
  return (
    <div className="bg-muted/30 space-y-3 rounded-lg border p-3 sm:col-span-2 lg:col-span-3">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="termo_aditivo" className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <FileSignature className="text-muted-foreground h-4 w-4 shrink-0" />
          <span>Upsell — Termo Aditivo a contrato existente</span>
        </Label>
        <Switch id="termo_aditivo" checked={ativo} disabled={Boolean(readOnly)}
          onCheckedChange={(v) => onChange(v ? { tipo_instrumento: "termo_aditivo" } : { tipo_instrumento: "contrato_integral", contrato_origem_id: "", contrato_origem_numero: "", contrato_origem_data: "" })} />
      </div>
      {ativo && (
        <div className="space-y-1.5">
          <Label htmlFor="contrato_origem_id" className="text-sm">Contrato principal</Label>
          <SearchSelect id="contrato_origem_id" value={value.contrato_origem_id} disabled={Boolean(readOnly) || !clienteId}
            options={opcoes} placeholder={clienteId ? "Selecione o contrato" : "Selecione o cliente primeiro"} searchPlaceholder="Pesquisar contrato…"
            emptyText={isError ? "Rode o script conectcon-ofertas-termo-aditivo.sql para listar os contratos." : "Nenhum contrato ganho para este cliente."}
            onChange={(id) => {
              const c = contratos.find((x) => x.oferta_id === id);
              onChange({ contrato_origem_id: id, contrato_origem_numero: c?.numero ?? "", contrato_origem_data: (c?.inicio ?? "").slice(0, 10) });
            }} />
          <p className="text-muted-foreground text-xs">O documento sai como Termo Aditivo com cláusula de ratificação do contrato principal, em vez do contrato integral. Mensalidades deste aditivo continuam como contratação própria (rescindível em separado).</p>
        </div>
      )}
    </div>
  );
}
