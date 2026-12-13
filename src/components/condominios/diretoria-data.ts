import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { unificarDiretoria } from "@/lib/cond-diretoria";
import type { Row } from "@/lib/row";
export async function buscarDiretoria(condominioId: string): Promise<Row[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("cond_diretoria_listar", { p_condominio: condominioId });
  if (error) throw new Error(/PGRST202|42883/.test(error.code ?? "") ? "Atualize o script de gestão unificada dos condomínios para consultar os responsáveis." : error.message);
  return unificarDiretoria((data ?? []) as Row[]);
}
export function useDiretoria(condominioId: string, enabled = true) {
  return useQuery({ queryKey: ["cond", "cond_unidades_vinculos", "gestao-unificada", condominioId], enabled: enabled && !!condominioId, queryFn: () => buscarDiretoria(condominioId) });
}
