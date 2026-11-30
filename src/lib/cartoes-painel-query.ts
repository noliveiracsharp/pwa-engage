import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { empresaDaConsulta } from "@/lib/financeiro-contexto";
import { pick } from "@/lib/row";
import { supabase } from "@/integrations/supabase/client";
import { painelCartoesSchema } from "@/lib/cartoes-painel";

export function usePainelCartoes() {
  const { empresa, usuario, isMaster, loading, escopoFinanceiro } = useAuth();
  const own = String(pick(usuario ?? {}, ["empresa_id", "id_empresa", "empresaid"]) ?? "");
  const ctx = empresaDaConsulta(escopoFinanceiro, isMaster, String(empresa?.["id"] ?? ""), own);
  return useQuery({
    queryKey: ["table", "financeiro_titulos", "painel-cartoes", ctx],
    enabled: !loading && !!usuario && !!ctx && ctx !== "__sem_empresa__",
    staleTime: 60_000,
    gcTime: 10 * 60_000,
    retry: false,
    queryFn: async () => {
      // One aggregate RPC. Never retry via table/RLS or carry another company's values.
      const { data, error } = await supabase.rpc("fn_financeiro_cartoes_painel" as never, { p_empresa_id: ctx } as never);
      if (error) {
        if (error.code === "PGRST202" || error.code === "42883") {
          throw new Error("A consulta dos cartões precisa ser atualizada. Execute o script conectcon-cartoes-painel.sql no SQL Editor.");
        }
        throw new Error("Não foi possível consultar os cartões e faturas. Tente novamente.");
      }
      return painelCartoesSchema.parse(data);
    },
  });
}