import { useQuery } from "@tanstack/react-query";
import { Mail, MessageCircle, AlertTriangle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";

export type UltimoEnvio = { titulo_id: string; canal: string; status: string; enviado_em: string; lido: boolean };

/** Último envio de cobrança por título (um item por canal). Sem a procedure, devolve mapa vazio. */
export function useUltimosEnvios(empresaId: string, ativo: boolean) {
  const q = useQuery({
    queryKey: ["cobranca-ultimos-envios", empresaId], enabled: ativo && !!empresaId, staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_cobranca_ultimos_envios" as never, { p_empresa_id: empresaId } as never);
      if (error) return [] as UltimoEnvio[];
      return (data ?? []) as unknown as UltimoEnvio[];
    },
  });
  const mapa = new Map<string, UltimoEnvio[]>();
  for (const e of q.data ?? []) mapa.set(e.titulo_id, [...(mapa.get(e.titulo_id) ?? []), e]);
  return mapa;
}

const dataCurta = (s: string) => new Date(s).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function CobrancaSelo({ envios, enviadaEm }: { envios?: UltimoEnvio[] | undefined; enviadaEm?: string | undefined }) {
  if (!envios?.length) {
    if (!enviadaEm) return null;
    return <span className="bg-primary/10 text-primary mt-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium" title="Cobrança enviada">Cobrança enviada • {dataCurta(enviadaEm)}</span>;
  }
  return <div className="mt-1 flex flex-wrap gap-1">{envios.map((e) => {
    const falhou = e.status === "falhou" || e.status === "incerto";
    const Icone = falhou ? AlertTriangle : e.canal === "whatsapp" ? MessageCircle : Mail;
    const canal = e.canal === "whatsapp" ? "WhatsApp" : "E-mail";
    const estado = falhou ? "falhou" : e.lido ? "lido" : "enviado";
    return <span key={e.canal} title={`${canal} ${estado} em ${new Date(e.enviado_em).toLocaleString("pt-BR")}`}
      className={cn("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium",
        falhou ? "bg-destructive/10 text-destructive" : e.lido ? "bg-success/15 text-success" : "bg-primary/10 text-primary")}>
      <Icone className="h-3 w-3 shrink-0" aria-label={canal} />{estado === "lido" ? "Lido" : estado === "falhou" ? "Falhou" : "Enviado"} • {dataCurta(e.enviado_em)}
    </span>;
  })}</div>;
}
