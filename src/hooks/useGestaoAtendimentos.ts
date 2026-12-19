import { useQuery } from "@tanstack/react-query";
import { useAuth } from "./useAuth";
import { supabase } from "@/integrations/supabase/client";
import type { Row } from "@/lib/row";

/** Atendimentos não presume gestão quando a confirmação falha ou ainda está carregando. */
export function useGestaoAtendimentos() {
  const { usuario, isMaster, loading } = useAuth();
  const uid = String(usuario?.["id"] ?? "");
  const q = useQuery({
    queryKey: ["gestao-atendimentos", uid],
    enabled: !loading && !!uid && !isMaster,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_meu_escopo" as never);
      if (error) throw error;
      const r = (Array.isArray(data) ? data[0] : data) as Row | null;
      return r?.["gestor"] === true;
    },
  });
  return { gestor: isMaster || q.data === true, carregando: !isMaster && (loading || q.isLoading) };
}