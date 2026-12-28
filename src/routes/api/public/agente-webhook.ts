import { createFileRoute } from "@tanstack/react-router";
import { eventoHubSchema, hubConfigurado, processarEventoHub, segredoConfere, type EventoHub } from "@/lib/agentes.server";

// Avisos do serviço externo dos agentes (Hub): chave do agente a conferir, sinal de vida, comandos a buscar e resultados.
// Só é aceito com a chave compartilhada no cabeçalho x-agente-secret e devolve apenas o que o agente precisa para trabalhar.
const json = (dados: Record<string, unknown>, status = 200) =>
  Response.json(dados, { status, headers: { "Cache-Control": "no-store" } });

const LIMITE_CORPO = 2_000_000;

export const Route = createFileRoute("/api/public/agente-webhook")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const hub = hubConfigurado();
        if (!hub) return json({ ok: false, erro: "serviço não configurado" }, 503);
        if (!(await segredoConfere(request.headers.get("x-agente-secret") ?? "", hub.segredo))) {
          return json({ ok: false, erro: "não autorizado" }, 401);
        }
        let ev: EventoHub;
        try {
          const bruto = await request.text();
          if (bruto.length > LIMITE_CORPO) return json({ ok: false, erro: "tamanho" }, 413);
          ev = eventoHubSchema.parse(JSON.parse(bruto));
        } catch {
          return json({ ok: false, erro: "dados" }, 400);
        }
        const r = await processarEventoHub(ev);
        return json(r.corpo, r.status);
      },
    },
  },
});
