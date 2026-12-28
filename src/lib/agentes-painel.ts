import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { tabelaLeitura } from "@/lib/procedures-lista";
import type { Row } from "@/lib/row";
import {
  lerAcoesAutocura, lerResultadoDiagnostico, type AcaoAutocura, type ResultadoDiagnostico, type SaudeDiagnostico, type StatusDiagnostico,
} from "@/lib/agentes";

/** Leituras e pedidos das telas do Watchdog (navegador). As regras e travas ficam no banco. */

type Retorno = { data: unknown; error: { message: string } | null };
export const rpcAgente = (fn: string, args: Record<string, unknown>): Promise<Retorno> =>
  (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<Retorno>)(fn, args);

export type Diagnostico = {
  id: string; dispositivo_id: string; atendimento_id: string | null; token_publico: string;
  expira_em: string | null; revogado_em: string | null; origem: string; status: StatusDiagnostico; simulado: boolean;
  resumo_saude: SaudeDiagnostico | null; resultado: ResultadoDiagnostico | null; acoes: AcaoAutocura[];
  mensagem_erro: string | null; iniciado_em: string | null; concluido_em: string | null; created_at: string | null;
};

const t = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const STATUS: StatusDiagnostico[] = ["aguardando", "executando", "concluido", "erro", "timeout"];
const SAUDES: SaudeDiagnostico[] = ["saudavel", "atencao", "critico"];

export function lerDiagnostico(r: Row): Diagnostico {
  const status = STATUS.find((s) => s === r["status"]) ?? "aguardando";
  return {
    id: String(r["id"] ?? ""), dispositivo_id: String(r["dispositivo_id"] ?? ""), atendimento_id: t(r["atendimento_id"]),
    token_publico: String(r["token_publico"] ?? ""), expira_em: t(r["expira_em"]), revogado_em: t(r["revogado_em"]),
    origem: String(r["origem"] ?? ""), status, simulado: r["simulado"] === true,
    resumo_saude: SAUDES.find((s) => s === r["resumo_saude"]) ?? null,
    resultado: status === "concluido" ? lerResultadoDiagnostico(r["resultado_json"]) : null,
    acoes: lerAcoesAutocura(r["acoes_autocura"]),
    mensagem_erro: t(r["mensagem_erro"]), iniciado_em: t(r["iniciado_em"]), concluido_em: t(r["concluido_em"]), created_at: t(r["created_at"]),
  };
}

/** Diagnóstico ainda mudando: em execução ou com reinício sem resposta. */
export const diagnosticoEmAndamento = (d: Diagnostico): boolean =>
  d.status === "executando" || d.acoes.some((a) => a.status === "pendente" || a.status === "enviado");

/** Últimos diagnósticos de um agente ou de um atendimento; atualiza sozinho enquanto algum estiver em andamento. */
export function useDiagnosticos(filtro: { dispositivo?: string | undefined; atendimento?: string | undefined }, ativo = true) {
  const coluna = filtro.atendimento ? "atendimento_id" : "dispositivo_id";
  const valor = filtro.atendimento ?? filtro.dispositivo ?? "";
  return useQuery({
    queryKey: ["table", "agente_diagnosticos", coluna, valor],
    enabled: ativo && !!valor,
    queryFn: async (): Promise<Diagnostico[]> => {
      const { data, error } = await tabelaLeitura("agente_diagnosticos").eq(coluna, valor).order("created_at", { ascending: false }).limit(30);
      if (error) throw new Error(String((error as { message?: string }).message ?? "Não foi possível ler os diagnósticos."));
      return ((data ?? []) as Row[]).map(lerDiagnostico);
    },
    refetchInterval: (q) => (q.state.data?.some(diagnosticoEmAndamento) ? 3000 : false),
  });
}

export function useAtualizarAgentes() {
  const qc = useQueryClient();
  return () => Promise.all([
    qc.invalidateQueries({ queryKey: ["table", "agente_diagnosticos"] }),
    qc.invalidateQueries({ queryKey: ["table", "agente_dispositivos"] }),
  ]);
}
