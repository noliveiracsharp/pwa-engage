import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

const TABLES = [
  "empresas",
  "pessoas",
  "pessoas_camposperson",
  "usuarios",
  "funcoes",
  "perfil",
  "menu",
  "kanban",
  "kanban_etapas",
  "atendimentos",
  "empresas_instancias",
  "empresas_camposperson",
  "empresas_notasrapidas",
  "parceiros",
  "orcamentos",
  "orcamento_itens",
  "relatorios",
];

/**
 * Subscribes to Supabase Realtime so any insert/update/delete on the app's
 * tables invalidates TanStack Query and the UI refreshes immediately,
 * no matter where the change came from (another user, another tab, SQL).
 */
export function useRealtimeRefresh() {
  const queryClient = useQueryClient();

  useEffect(() => {
    let atualizarAtendimentos: ReturnType<typeof setTimeout> | undefined;
    const channel = supabase
      .channel("atendeai-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public" },
        (payload) => {
          const table = (payload as { table?: string }).table;
          if (table === "atendimentos") {
            clearTimeout(atualizarAtendimentos);
            atualizarAtendimentos = setTimeout(() => {
              void queryClient.invalidateQueries({ queryKey: ["table", "atendimentos"] });
            }, 400);
          } else if (table) {
            queryClient.invalidateQueries({ queryKey: ["table", table] });
          } else {
            queryClient.invalidateQueries({ queryKey: ["table"] });
          }
        },
      )
      .subscribe();

    return () => {
      clearTimeout(atualizarAtendimentos);
      supabase.removeChannel(channel);
    };
  }, [queryClient]);
}

export { TABLES as REALTIME_TABLES };
