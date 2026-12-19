import { useQuery } from "@tanstack/react-query";
import { useAuth } from "./useAuth";
import { lerPlanner } from "@/lib/planner-escopo";

export function useGestaoPlanner(empresaId: string) {
  const { usuario, loading } = useAuth();
  const uid = String(usuario?.["id"] ?? "");
  const q = useQuery({
    queryKey: ["gestao-planner", uid, empresaId], enabled: !loading && !!uid && !!empresaId,
    staleTime: 60_000, retry: false,
    queryFn: () => lerPlanner<{ usuario_id: string; gestor: boolean }[]>("fn_planner_escopo", { p_empresa_id: empresaId }),
  });
  return { gestor: q.data?.[0]?.gestor === true, carregando: loading || q.isLoading, error: q.error };
}
