import { z } from "zod";
import { clienteBanco } from "@/lib/fluxos-conversa.server";
import { segredoServidor } from "@/lib/push-envio.server";
import { calcularSaudeDiagnostico, lerResultadoDiagnostico, resultadoSimulado, type FalhaDespacho } from "@/lib/agentes";

/**
 * Ponte entre o ConectCon e o serviço externo que conversa com os agentes (Hub).
 * O banco só aceita estes pedidos com a chave privada do servidor (INTERFONE_WHATS_SEGREDO);
 * o Hub só é aceito/chamado com AGENTE_HUB_SEGREDO. Só roda no servidor.
 */

type Banco = ReturnType<typeof clienteBanco>;

type ComandoReservado = {
  comando_id: string;
  dispositivo_id: string;
  diagnostico_id: string | null;
  tipo: "RUN_DIAGNOSTIC" | "RESTART_SERVICE" | "PING_HOST";
  payload: Record<string, unknown>;
  simulado: boolean;
  restaurados?: string[];
};

export type RetornoDespacho = { ok: true; simulado: boolean } | { ok: false; erro: FalhaDespacho };

/** Endereço e chave do Hub; null quando o ambiente ainda não foi configurado. */
export function hubConfigurado(): { url: string; segredo: string } | null {
  const url = (process.env["AGENTE_HUB_URL"] ?? "").trim().replace(/\/+$/, "");
  const segredo = process.env["AGENTE_HUB_SEGREDO"] ?? "";
  return /^https?:\/\//i.test(url) && segredo ? { url, segredo } : null;
}

/** Situação da configuração, sem expor valores. */
export function situacaoHub(): { servidor: boolean; hub: boolean } {
  return { servidor: !!segredoServidor(), hub: !!hubConfigurado() };
}

/** Comparação de chaves sem revelar, pelo tempo de resposta, quanto do valor está certo. */
export async function segredoConfere(recebido: string, esperado: string): Promise<boolean> {
  if (!recebido || !esperado) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(recebido)),
    crypto.subtle.digest("SHA-256", enc.encode(esperado)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let dif = 0;
  for (let i = 0; i < x.length; i++) dif |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return dif === 0;
}

/** Grava o resultado de um comando e, quando for o caso, a faixa de saúde do diagnóstico. */
async function concluirComando(
  db: Banco, segredo: string, comandoId: string, status: "executado" | "erro" | "timeout", resposta: Record<string, unknown>,
): Promise<{ ok: boolean; aplicado: boolean }> {
  // Só um diagnóstico dentro do contrato recebe faixa de saúde; o banco recusa diagnóstico "executado" sem ela.
  const lido = status === "executado" ? lerResultadoDiagnostico(resposta) : null;
  const { data, error } = await db.rpc("agente_hub_comando_concluir", {
    p_segredo: segredo, p_comando: comandoId, p_status: status,
    p_resposta: lido ?? resposta, p_resumo: lido ? calcularSaudeDiagnostico(lido) : null,
  });
  if (error) {
    console.error("agentes concluir", error.message);
    return { ok: false, aplicado: false };
  }
  const r = (data ?? {}) as { ok?: boolean; aplicado?: boolean; tipo?: string; diagnostico_id?: string | null; resultado?: unknown };
  // Serviço restaurado: o relatório aberto mudou, então a faixa de saúde é recalculada.
  const atualizado = r.tipo === "RESTART_SERVICE" && r.diagnostico_id ? lerResultadoDiagnostico(r.resultado) : null;
  if (atualizado && r.diagnostico_id) {
    const { error: e2 } = await db.rpc("agente_hub_diagnostico_resumo", {
      p_segredo: segredo, p_diagnostico: r.diagnostico_id, p_resumo: calcularSaudeDiagnostico(atualizado),
    });
    if (e2) console.error("agentes resumo", e2.message);
  }
  return { ok: r.ok === true, aplicado: r.aplicado === true };
}

/** Resposta de mentira, sempre a partir de um comando que já nasceu marcado como simulação. */
function respostaSimulada(c: ComandoReservado): Record<string, unknown> {
  if (c.tipo === "RUN_DIAGNOSTIC") return resultadoSimulado(c.payload["servicos"], c.payload["equipamentos"], c.restaurados ?? []);
  if (c.tipo === "RESTART_SERVICE") return { status_final: "running", mensagem: "Serviço reiniciado (simulação)." };
  return { mensagem: "Simulação." };
}

/**
 * Entrega um comando já autorizado e gravado pelo banco (painel ou link público).
 * Cada comando sai uma única vez. Envio incerto nunca é repetido automaticamente: reinício não tem como ser desfeito.
 */
export async function despacharComando(comandoId: string): Promise<RetornoDespacho> {
  const segredo = segredoServidor();
  if (!segredo) return { ok: false, erro: "servidor_nao_configurado" };
  const db = clienteBanco();
  const { data, error } = await db.rpc("agente_hub_comandos_reservar", { p_segredo: segredo, p_comando: comandoId });
  if (error) {
    console.error("agentes reservar", error.message);
    return { ok: false, erro: "banco" };
  }
  const c = ((data ?? []) as ComandoReservado[])[0];
  if (!c) return { ok: false, erro: "nao_encontrado" };

  if (c.simulado) {
    const r = await concluirComando(db, segredo, c.comando_id, "executado", respostaSimulada(c));
    return r.ok ? { ok: true, simulado: true } : { ok: false, erro: "banco" };
  }

  const hub = hubConfigurado();
  if (!hub) {
    await concluirComando(db, segredo, c.comando_id, "erro", { mensagem: "O serviço que conversa com os agentes não está configurado neste ambiente." });
    return { ok: false, erro: "hub_nao_configurado" };
  }
  try {
    const r = await fetch(`${hub.url}/api/agente/comando`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-agente-secret": hub.segredo },
      body: JSON.stringify({ comando_id: c.comando_id, dispositivo_id: c.dispositivo_id, diagnostico_id: c.diagnostico_id, tipo: c.tipo, payload: c.payload }),
      signal: AbortSignal.timeout(8000),
    });
    if (r.ok) return { ok: true, simulado: false };
    console.error("agentes hub recusou", r.status);
    // O Hub respondeu que não aceitou: o comando não foi executado.
    await concluirComando(db, segredo, c.comando_id, "erro", { mensagem: "O serviço que conversa com os agentes recusou o pedido." });
  } catch (e) {
    console.error("agentes hub sem resposta", e instanceof Error ? e.message : e);
    // Sem resposta: não dá para saber se chegou. Fica como "sem resposta" e um resultado atrasado ainda é aceito.
    await concluirComando(db, segredo, c.comando_id, "timeout", { mensagem: "O serviço que conversa com os agentes não respondeu." });
  }
  return { ok: false, erro: "hub_indisponivel" };
}

/** O que o Hub pode avisar ao ConectCon. */
export const eventoHubSchema = z.discriminatedUnion("evento", [
  z.object({ evento: z.literal("autenticar"), token: z.string().min(8).max(100) }),
  z.object({
    evento: z.literal("heartbeat"),
    dispositivo_id: z.string().uuid(),
    metricas: z.record(z.string().max(60), z.union([z.number().finite(), z.string().max(200), z.boolean(), z.null()])).optional(),
    hostname: z.string().max(200).optional(),
    versao_agente: z.string().max(60).optional(),
    ip_local: z.string().max(60).optional(),
    subrede_local: z.string().max(60).optional(),
    sistema_operacional: z.enum(["windows", "linux_arm64", "linux_amd64"]).optional(),
  }),
  z.object({ evento: z.literal("comandos_pendentes"), dispositivo_id: z.string().uuid() }),
  z.object({
    evento: z.literal("comando_resultado"),
    comando_id: z.string().uuid(),
    status: z.enum(["executado", "erro", "timeout"]),
    resposta: z.record(z.string(), z.unknown()).default({}),
  }),
]);
export type EventoHub = z.infer<typeof eventoHubSchema>;

/** Processa um aviso do Hub já autenticado pela rota. Devolve só o que o Hub precisa para seguir. */
export async function processarEventoHub(ev: EventoHub): Promise<{ status: number; corpo: Record<string, unknown> }> {
  const segredo = segredoServidor();
  if (!segredo) return { status: 503, corpo: { ok: false, erro: "servidor não configurado" } };
  const db = clienteBanco();
  const falha = (onde: string, mensagem: string) => {
    console.error(`agente-webhook ${onde}`, mensagem);
    return { status: 500, corpo: { ok: false, erro: "banco" } };
  };

  if (ev.evento === "autenticar") {
    const { data, error } = await db.rpc("agente_hub_autenticar", { p_segredo: segredo, p_token: ev.token });
    if (error) return falha("autenticar", error.message);
    const r = (data ?? {}) as Record<string, unknown>;
    return { status: r["ok"] === true ? 200 : 404, corpo: r };
  }
  if (ev.evento === "heartbeat") {
    const dados = {
      metricas: ev.metricas ?? null, hostname: ev.hostname ?? null, versao_agente: ev.versao_agente ?? null,
      ip_local: ev.ip_local ?? null, subrede_local: ev.subrede_local ?? null, sistema_operacional: ev.sistema_operacional ?? null,
    };
    const { data, error } = await db.rpc("agente_hub_heartbeat", { p_segredo: segredo, p_dispositivo: ev.dispositivo_id, p_dados: dados });
    if (error) return falha("heartbeat", error.message);
    const r = (data ?? {}) as Record<string, unknown>;
    return { status: r["ok"] === true ? 200 : 404, corpo: { ok: r["ok"] === true } };
  }
  if (ev.evento === "comandos_pendentes") {
    // O Hub nunca recebe simulação: essas são resolvidas dentro do ConectCon.
    const { data, error } = await db.rpc("agente_hub_comandos_reservar", { p_segredo: segredo, p_dispositivo: ev.dispositivo_id, p_reais: true });
    if (error) return falha("pendentes", error.message);
    const comandos = ((data ?? []) as ComandoReservado[]).map((c) => ({
      comando_id: c.comando_id, dispositivo_id: c.dispositivo_id, diagnostico_id: c.diagnostico_id, tipo: c.tipo, payload: c.payload,
    }));
    return { status: 200, corpo: { ok: true, comandos } };
  }
  const r = await concluirComando(db, segredo, ev.comando_id, ev.status, ev.resposta);
  return r.ok ? { status: 200, corpo: { ok: true, aplicado: r.aplicado } } : { status: 404, corpo: { ok: false } };
}
