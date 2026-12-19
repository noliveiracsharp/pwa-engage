import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { clienteBanco, conduzirFluxo, type Recebido } from "@/lib/fluxos-conversa.server";
import { enviarPushPendentes, segredoServidor } from "@/lib/push-envio.server";

// Mensagem do visitante no chat do site. Quem prova o acesso é a sessão da conversa (conferida no banco);
// a resposta nunca devolve dados do atendimento, só o que o chat precisa para seguir.
const Corpo = z.object({
  sessao: z.string().min(20).max(200),
  atendimento: z.string().uuid(),
  texto: z.string().max(4000).default(""),
});

type Retorno = Recebido & { encerrada?: boolean; limite?: boolean; token?: string | null; nome?: string | null };

const json = (dados: Record<string, unknown>, status = 200) =>
  Response.json(dados, { status, headers: { "Cache-Control": "no-store" } });

export const Route = createFileRoute("/api/public/widget-mensagem")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        let c: z.infer<typeof Corpo>;
        try {
          c = Corpo.parse(await request.json());
        } catch {
          return json({ ok: false, erro: "dados" }, 400);
        }
        const texto = c.texto.trim();
        const segredo = segredoServidor();
        if (!segredo) return json({ ok: false, erro: "serviço não configurado" }, 503);
        const db = clienteBanco();
        const { data, error } = await db.rpc("widget_fluxo_receber", {
          p_segredo: segredo, p_sessao: c.sessao, p_atendimento: c.atendimento, p_texto: texto,
        });
        if (error) {
          if (/Conversa não encontrada|Sessão inválida/i.test(error.message)) return json({ ok: false, erro: "conversa" }, 404);
          // Banco ainda sem o script da triagem: mantém o caminho anterior, direto para a equipe.
          console.error("widget-mensagem receber", error.message);
          if (!texto) return json({ ok: true, robo: false });
          const { error: e2 } = await db.rpc("widget_enviar", { p_sessao: c.sessao, p_atendimento: c.atendimento, p_texto: texto });
          if (e2) {
            console.error("widget-mensagem enviar", e2.message);
            return json({ ok: false, erro: "envio" }, 500);
          }
          return json({ ok: true, robo: false });
        }
        const r = (data ?? {}) as Retorno;
        if (r.encerrada) return json({ ok: true, encerrada: true });
        if (r.limite) return json({ ok: false, erro: "limite" }, 429);
        // Mensagem gravada: os gatilhos do banco enfileiraram o aviso à equipe; envia agora.
        if (texto) await enviarPushPendentes().catch((e: unknown) => console.error("widget-mensagem push", e));
        if (!r.fluxo || !r.token) return json({ ok: true, robo: false });

        try {
          await conduzirFluxo({
            db, k: r.token, recebido: { ...r, fluxo: r.fluxo }, texto, tipo: "texto",
            telefone: r.telefone ?? "", nome: r.nome ?? "",
          });
        } catch (e) {
          // O robô não pode deixar o visitante sem ninguém: em qualquer falha, a equipe assume.
          console.error("widget-mensagem fluxo", e);
          await db.rpc("fluxo_webhook_acao", { p_token: r.token, p_atendimento: r.atendimento_id, p_acao: "modo", p_dados: { modo: "Humano" } })
            .then(({ error: eH }) => { if (eH) console.error("widget-mensagem humano", eH.message); });
        }
        // O chamado pode ter entrado na fila neste passo.
        await enviarPushPendentes().catch((e: unknown) => console.error("widget-mensagem push fila", e));
        return json({ ok: true, robo: true });
      },
    },
  },
});
