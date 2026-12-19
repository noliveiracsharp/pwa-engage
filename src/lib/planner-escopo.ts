import { supabase } from "@/integrations/supabase/client";
import type { Row } from "@/lib/row";

export const AVISO_PLANNER = "Você acompanha suas tarefas, inclusive as que delegou, e os compromissos em que participa. As agendas dos colegas ficam disponíveis apenas para perfis de gestão.";
export function agendasNoEscopo(me: string, gestor: boolean, alvo: string, extras: string[]): string[] {
  return gestor ? [...new Set([alvo, ...extras])].slice(0, 50) : [me];
}
/** Sem leitura direta de tabelas ou fallback que amplie a visão quando o SQL falta. */
export async function lerPlanner<T>(funcao: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(funcao as never, args as never);
  if (error) throw new Error(error.code === "PGRST202" || error.code === "42883"
    ? "Atualização do Planner pendente: execute o script de Perfil gestor do Planner no banco."
    : "Não foi possível carregar o Planner. Tente novamente.");
  return data as T;
}
export type AgendaPlanner = { expedientes: Row[]; bloqueios: Row[]; reunioes: Row[] };
