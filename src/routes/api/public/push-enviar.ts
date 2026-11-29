import { createFileRoute } from "@tanstack/react-router";
import { enviarPushPendentes } from "@/lib/push-envio.server";

/** Esvazia a fila de notificações. Não recebe dados: só dispara o envio do que o banco já enfileirou. */
export const Route = createFileRoute("/api/public/push-enviar")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        // Atraso opcional (máx. 30s) para o teste "com o app fechado"; não recebe outros dados.
        const atraso = Math.min(30, Math.max(0, Number(new URL(request.url).searchParams.get("atraso")) || 0));
        if (atraso) await new Promise((r) => setTimeout(r, atraso * 1000));
        const r = await enviarPushPendentes();
        return Response.json({ ok: !r.erro, enviados: r.enviados }, { status: r.erro === "não configurado" ? 503 : 200 });
      },
    },
  },
});
