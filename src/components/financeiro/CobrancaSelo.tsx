import { useQuery } from "@tanstack/react-query";
import { Mail, MessageCircle, AlertTriangle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { estadoEnvio } from "@/lib/cobranca-comprovacao";
import { cn } from "@/lib/utils";

export type UltimoEnvio = { titulo_id: string; canal: string; status: string; enviado_em: string; lido: boolean; destino?: string | null; nota_posterior?: boolean };

/** Último envio por canal; a falha fica explícita, nunca significa ausência de envios. */
export function useUltimosEnvios(empresaId: string, ativo: boolean) {
  const q = useQuery({
    queryKey: ["cobranca-ultimos-envios", empresaId], enabled: ativo && !!empresaId, staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_cobranca_ultimos_envios" as never, { p_empresa_id: empresaId } as never);
      if (error) throw error;
      return (data ?? []) as unknown as UltimoEnvio[];
    },
  });
  const mapa = new Map<string, UltimoEnvio[]>();
  for (const e of q.data ?? []) mapa.set(e.titulo_id, [...(mapa.get(e.titulo_id) ?? []), e]);
  return Object.assign(mapa, { indisponivel: q.isError });
}

const dataCurta = (s: string) => new Date(s).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function CobrancaSelo({ envios, enviadaEm, onAbrir }: { envios?: UltimoEnvio[] | undefined; enviadaEm?: string | undefined; onAbrir: () => void }) {
  if (!envios?.length) {
    if (!enviadaEm) return null;
    return <button type="button" onClick={ev => { ev.stopPropagation(); onAbrir(); }} className="bg-primary/10 text-primary mt-1 inline-flex min-h-11 items-center rounded px-2 text-xs sm:min-h-7" title="Ver histórico; registro legado sem detalhe de confirmação">Envio legado registrado • {dataCurta(enviadaEm)}</button>;
  }
  return <div className="mt-1 flex flex-wrap gap-1">{envios.map((e) => {
    const falhou = e.status === "falhou" || e.status === "incerto";
    const Icone = falhou ? AlertTriangle : e.canal === "whatsapp" ? MessageCircle : Mail;
    const canal = e.canal === "whatsapp" ? "WhatsApp" : "E-mail";
    const estado = estadoEnvio(e.status, e.lido);
    return <button type="button" key={e.canal} onClick={ev => { ev.stopPropagation(); onAbrir(); }} title={`${canal}: ${e.destino || "destino no histórico"}. ${estado}. Data do envio, não da leitura. Ver histórico.`}
      className={cn("inline-flex min-h-11 items-center gap-1 rounded px-2 py-1 text-xs font-medium sm:min-h-7",
        falhou ? "bg-destructive/10 text-destructive" : e.lido ? "bg-success/15 text-success" : "bg-primary/10 text-primary")}>
      <Icone className="h-3 w-3 shrink-0" aria-label={canal} />{canal} • {estado} • envio {dataCurta(e.enviado_em)}
    </button>;
  })}{envios.some(e => e.nota_posterior) && <button type="button" className="min-h-11 rounded border border-warning/40 bg-warning/10 px-2 text-left text-xs text-warning sm:min-h-7" onClick={ev => { ev.stopPropagation(); onAbrir(); }}>Nota: autorização registrada após os envios — conferir</button>}</div>;
}
