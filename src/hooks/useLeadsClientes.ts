import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/**
 * Clientes marcados como Lead na empresa ativa (a view parceiros não traz essa coluna).
 * `disponivel` fica falso enquanto o script conectcon-crm-consolidado.sql não foi rodado: nada de Lead aparece na tela.
 */
export function useLeadsClientes(empresaId: string | number | null | undefined) {
  const q = useQuery({
    queryKey: ["parceiros_leads", empresaId ?? null], retry: false, staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_parceiros_leads" as never, { p_empresa_id: empresaId ?? null } as never);
      if (error) throw new Error(error.message);
      return ((data ?? []) as unknown as { id: string }[]).map((r) => String(r.id));
    },
  });
  const ids = useMemo(() => new Set(q.data ?? []), [q.data]);
  return { ids, disponivel: q.isSuccess, carregando: q.isPending };
}
