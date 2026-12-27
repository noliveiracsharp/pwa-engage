import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/integrations/supabase/client";
import { dispararMensagem } from "@/lib/atendimentos-envio";
import { enviarPushPendentes } from "@/lib/push-envio.server";
import { detectarNota, ehCortesia, ehRespostaDaPesquisa, notaDaLinha } from "@/lib/csat";
import { interpretarAgente, transcreverAgente, type IaAgente } from "@/lib/crm-agente.server";
import { lerComprovanteUrl } from "@/lib/comprovante-ocr.server";
import { escolhaConvite, textoConviteAgente, type CanalConvite } from "@/lib/crm-agente";
import { clienteBanco, conduzirFluxo, type Recebido } from "@/lib/fluxos-conversa.server";

// Recebe as mensagens da Z-API ("Ao receber"). A chave ?k= identifica a instância.
const Payload = z
  .object({
    type: z.string().optional(),
    phone: z.string().max(40).optional(),
    fromMe: z.boolean().optional(),
    isGroup: z.boolean().optional(),
    senderName: z.string().max(200).optional().nullable(),
    chatName: z.string().max(200).optional().nullable(),
    messageId: z.string().max(200).optional(),
    text: z.object({ message: z.string().max(8000).optional() }).partial().optional().nullable(),
    image: z.object({ imageUrl: z.string().optional(), caption: z.string().optional() }).partial().optional().nullable(),
    audio: z.object({ audioUrl: z.string().optional(), mimeType: z.string().optional() }).partial().optional().nullable(),
    video: z.object({ videoUrl: z.string().optional(), caption: z.string().optional() }).partial().optional().nullable(),
    document: z.object({ documentUrl: z.string().optional(), fileName: z.string().optional() }).partial().optional().nullable(),
  })
  .passthrough();

/** Converte o status da Z-API para o usado nos balões. */
export function statusDeZapi(s: string): "enviado" | "entregue" | "lido" | null {
  const v = s.toUpperCase();
  if (v === "READ" || v === "PLAYED" || v === "READ_BY_ME") return "lido";
  if (v === "RECEIVED" || v === "DELIVERED" || v === "DELIVERY_ACK") return "entregue";
  if (v === "SENT") return "enviado";
  return null;
}

const ok = (extra: Record<string, unknown> = {}) => Response.json({ ok: true, ...extra });

export const Route = createFileRoute("/api/public/zapi-webhook")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      GET: async () => ok({ info: "Endereço de recebimento do ConectCon HUB" }),
      POST: async ({ request }) => {
        const url = new URL(request.url);
        const k = url.searchParams.get("k") ?? "";
        if (!/^[a-f0-9]{20,128}$/i.test(k)) return new Response("Unauthorized", { status: 401 });

        let body: z.infer<typeof Payload>;
        try {
          body = Payload.parse(await request.json());
        } catch {
          return new Response("Bad request", { status: 400 });
        }
        const tipoEvt = String(body.type ?? "").toLowerCase();
        const raw0 = body as Record<string, unknown>;
        const db = clienteBanco();

        // Confirmação de entrega/leitura (✓ enviado, ✓✓ entregue, ✓✓ azul lido).
        if (tipoEvt.includes("messagestatus") || (tipoEvt.includes("status") && Array.isArray(raw0["ids"]))) {
          const st = statusDeZapi(String(raw0["status"] ?? ""));
          const ids = (Array.isArray(raw0["ids"]) ? raw0["ids"] : [raw0["messageId"] ?? raw0["id"]])
            .filter((v): v is string => typeof v === "string" && v.length > 0 && v.length <= 200)
            .slice(0, 100);
          if (!st || ids.length === 0) return ok({ ignorada: true });
          const { error } = await db.rpc("zapi_webhook_status" as never, { p_token: k, p_ids: ids, p_status: st } as never);
          if (error && !/function|schema cache/i.test(error.message)) {
            console.error("zapi-webhook status", error.message);
            return new Response("Erro ao registrar status", { status: 500 });
          }
          return ok({ status: st });
        }

        // Cliente digitando/gravando: avisa a tela do atendimento em tempo real.
        if (tipoEvt.includes("presence")) {
          if (!body.phone || body.isGroup) return ok({ ignorada: true });
          const st = String(raw0["status"] ?? "").toLowerCase();
          const { data: atId, error } = await db.rpc("zapi_webhook_presenca" as never, { p_token: k, p_telefone: body.phone } as never);
          if (error) {
            if (!/function|schema cache/i.test(error.message)) console.error("zapi-webhook presenca", error.message);
            return ok({ ignorada: true });
          }
          if (atId) {
            const canal = db.channel("chat_presence");
            await canal.httpSend("presenca", { atendimento_id: String(atId), status: st }).catch((e: unknown) => console.error("zapi-webhook presenca envio", e));
            void db.removeChannel(canal);
          }
          return ok({ presenca: st });
        }

        // Reação (emoji) a uma mensagem: grava no balão correspondente, sem abrir atendimento nem acionar o robô.
        {
          const reac = raw0["reaction"] as { value?: unknown; reactionBy?: unknown; referencedMessage?: { messageId?: unknown } } | undefined;
          const ref = reac && typeof reac === "object" ? reac.referencedMessage?.messageId : undefined;
          if (typeof ref === "string" && ref && ref.length <= 200) {
            if (body.isGroup || !body.phone) return ok({ ignorada: true });
            const emoji = typeof reac!.value === "string" ? reac!.value.slice(0, 16) : "";
            const { error: eR } = await db.rpc("zapi_webhook_reacao" as never, {
              p_token: k, p_telefone: body.phone, p_mensagem: ref, p_emoji: emoji, p_de_nos: body.fromMe === true,
            } as never);
            if (eR && !/function|schema cache/i.test(eR.message)) console.error("zapi-webhook reacao", eR.message);
            return ok({ reacao: emoji || "removida" });
          }
        }

        // Só mensagens recebidas de contatos (ignora grupos e as enviadas por nós).
        if (body.fromMe || body.isGroup || !body.phone) return ok({ ignorada: true });
        if (/delivery|connected|disconnected/.test(tipoEvt)) return ok({ ignorada: true });

        // Lista de bloqueio (spam): descarta sem abrir atendimento. Sem o script, segue normal.
        {
          const { data: bloq, error: eB } = await db.rpc("atendimento_contato_bloqueado" as never, { p_token: k, p_telefone: body.phone } as never);
          if (eB && !/function|schema cache/i.test(eB.message)) console.error("zapi-webhook bloqueio", eB.message);
          if (bloq === true) return ok({ ignorada: true, bloqueado: true });
        }

        let texto = body.text?.message ?? "";
        // Resposta da lista interativa: o id da linha é o número da opção.
        const lr = (body as Record<string, unknown>)["listResponseMessage"] as { selectedRowId?: string; title?: string } | undefined;
        if (lr?.selectedRowId) texto = String(lr.selectedRowId);
        let tipo = "texto";
        let midia: string | null = null;
        if (body.image?.imageUrl) { tipo = "imagem"; midia = body.image.imageUrl; const b = body as Record<string, unknown>; texto = body.image.caption ?? (typeof b["caption"] === "string" ? b["caption"] : "") ?? body.text?.message ?? ""; if (!texto && body.text?.message) texto = body.text.message; }
        else if (body.audio?.audioUrl) { tipo = "audio"; midia = body.audio.audioUrl; }
        else if (body.video?.videoUrl) { tipo = "video"; midia = body.video.videoUrl; texto = body.video.caption ?? ""; }
        else if (body.document?.documentUrl) { tipo = "documento"; midia = body.document.documentUrl; texto = body.document.fileName ?? ""; }

        // Agente Comercial (agente_crm): roda antes do filtro de notificações, pois só atende colaboradores cadastrados.
        {
          const { data: ag, error: eAg } = await db.rpc("crm_agente_identificar" as never, { p_token: k, p_telefone: body.phone } as never);
          if (eAg && !/function|schema cache/i.test(eAg.message)) console.error("zapi-webhook agente", eAg.message);
          const col = ag as { nome?: string; instancia?: Record<string, unknown> } | null;
          if (col?.instancia) {
            const responder = (t: string) => dispararMensagem({ instancia: col.instancia!, telefone: body.phone!, texto: t, mensagemId: null, atendimentoId: null }).catch((e: unknown) => console.error("zapi-webhook agente envio", e));
            type Pend = { id: string; titulo: string; inicio: string; sala: string; video: boolean; modalidade?: string | null; local?: string | null; duracao_min: number; convidados?: { nome?: string; email?: string; telefone?: string }[] };
            const linkSala = (sala: string, video = true) => `${url.origin}/chamada/${sala}${video ? "" : "?audio=1"}`;
            const concluir = (id: string, enviado: boolean) => db.rpc("crm_agente_reuniao_concluir" as never, { p_token: k, p_telefone: body.phone, p_reuniao: id, p_enviado: enviado } as never);
            // Envia o convite da reunião pelo canal escolhido; devolve a linha de confirmação para o colaborador.
            const enviarConvite = async (r: Pend, canal: CanalConvite): Promise<string> => {
              const link = linkSala(r.sala, r.video);
              if (canal === "email") {
                const para = (r.convidados ?? []).map((c) => String(c.email ?? "").trim()).filter((e) => /\S+@\S+\.\S+/.test(e));
                if (!para.length) return "⚠️ Não encontrei e-mail do cliente. Envie o e-mail por aqui ou responda *2* para receber o convite e repassar no WhatsApp.";
                const res = await fetch(`${SUPABASE_URL}/functions/v1/cobranca-regua`, {
                  method: "POST", headers: { apikey: SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" },
                  body: JSON.stringify({ acao: "agente_reuniao_convite", token: k, telefone: body.phone, reuniao_id: r.id, para, link }),
                }).catch(() => null);
                const j = res ? ((await res.json().catch(() => ({}))) as { ok?: boolean; erro?: string }) : {};
                if (!res?.ok || !j.ok) return `⚠️ Não consegui enviar o e-mail${j.erro ? ` (${j.erro})` : ""}. Use o botão "Enviar por e-mail" na reunião do Planner.`;
                await concluir(r.id, true);
                return `✉️ Convite enviado por e-mail para ${para.join(", ")}.`;
              }
              const convite = textoConviteAgente({ ...r, link });
              const fone = (r.convidados ?? []).map((c) => String(c.telefone ?? "").replace(/\D/g, "")).find((f) => f.length >= 10);
              await concluir(r.id, true);
              if (fone) {
                await dispararMensagem({ instancia: col.instancia!, telefone: fone.length <= 11 ? `55${fone}` : fone, texto: convite, mensagemId: null, atendimentoId: null });
                return `💬 Convite enviado por WhatsApp para ${fone}.`;
              }
              return `💬 Não tenho o WhatsApp do cliente. Encaminhe a mensagem abaixo para ele:\n\n${convite}`;
            };
            try {
              // Resposta ao menu do convite (1 e-mail / 2 WhatsApp / 3 não enviar) da última reunião agendada pelo Agente.
              const esc = tipo === "texto" ? escolhaConvite(texto) : null;
              if (esc) {
                const { data: pd } = await db.rpc("crm_agente_reuniao_pendente" as never, { p_token: k, p_telefone: body.phone } as never);
                const pend = pd as Pend | null;
                if (pend?.id) {
                  if (esc === "nao") { await concluir(pend.id, false); await responder("👍 Ok, convite não enviado. Você pode enviar depois pelo Planner."); }
                  else await responder(await enviarConvite(pend, esc));
                  return ok({ agente: true });
                }
              }
              const { data: iaRaw, error: eIa } = await db.rpc("crm_agente_ia" as never, { p_token: k, p_telefone: body.phone } as never);
              if (eIa) console.error("zapi-webhook agente ia", eIa.message);
              const ia = (iaRaw ?? null) as IaAgente;
              // Foto (ou PDF) de nota fiscal: OCR e reembolso pendente para o Financeiro aprovar.
              const pdf = tipo === "documento" && /\.pdf$/i.test(texto);
              if (midia && (tipo === "imagem" || pdf)) {
                const legenda = pdf ? "" : texto.trim();
                const leitura = await lerComprovanteUrl(midia, pdf, ia, legenda || undefined);
                if (!leitura.valor) { await responder(`🧾 Não consegui ler o valor da nota${leitura.erro ? ` (${leitura.erro})` : ""}. Tire outra foto mais nítida ou lance em Reembolsos no Hub.`); return ok({ agente: true }); }
                const { error: eR } = await db.rpc("crm_agente_reembolso" as never, { p_token: k, p_telefone: body.phone, p_dados: { ...leitura, comprovante: midia, observacao: legenda || null } } as never);
                if (eR) { console.error("zapi-webhook reembolso", eR.message); await responder(`🧾 Li a nota, mas não consegui lançar (${eR.message}). Tente de novo ou lance em Reembolsos no Hub.`); return ok({ agente: true }); }
                const cat: Record<string, string> = { alimentacao: "Alimentação", combustivel: "Combustível", pedagio: "Pedágio", estacionamento: "Estacionamento", hospedagem: "Hospedagem", transporte: "Transporte", material: "Material", outros: "Outros" };
                const dataBr = leitura.data ? leitura.data.split("-").reverse().join("/") : "hoje";
                await responder([
                  "🧾 *Reembolso registrado!*",
                  `• Estabelecimento: ${leitura.estabelecimento ?? "não identificado"}`,
                  `• Categoria: ${cat[leitura.categoria ?? "outros"] ?? "Outros"}${legenda ? ` (${legenda})` : ""}`,
                  `• Data: ${dataBr}`,
                  `• Valor: ${leitura.valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}`,
                  ...(legenda ? [] : ["", "✍️ Quer dizer do que se trata? Responda em até 15 min (texto ou áudio), ex.: \"almoço com cliente Reserva da Mata\"."]),
                  "", "📌 Enviado para aprovação do Financeiro em Reembolsos. Se algo estiver errado, corrija lá antes da aprovação.",
                ].join("\n"));
                return ok({ agente: true, reembolso: true });
              }
              const tr = tipo === "audio" && midia ? await transcreverAgente(midia, { clientToken: String(col.instancia["client_token"] ?? col.instancia["security_token"] ?? "") || undefined, mimeType: body.audio?.mimeType, ia }) : { texto };
              const relato = tr.texto;
              if (!relato.trim()) { await responder(tipo === "audio" ? `Não consegui ouvir o áudio agora${tr.motivo ? ` (motivo: ${tr.motivo})` : ""}. Tente de novo ou envie em texto.` : "Não consegui entender a mensagem. Envie em texto ou um áudio mais claro."); return ok({ agente: true }); }
              // Complemento da última nota enviada sem legenda (até 15 min): vira a observação do reembolso.
              {
                const { data: obs, error: eO } = await db.rpc("crm_agente_reembolso_obs" as never, { p_token: k, p_telefone: body.phone, p_texto: relato.trim() } as never);
                if (eO && !/function|schema cache/i.test(eO.message)) console.error("zapi-webhook reembolso obs", eO.message);
                const o = obs as { id?: string; valor?: number } | null;
                if (o?.id) { await responder(`✍️ Descrição adicionada ao reembolso${o.valor ? ` de ${Number(o.valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}` : ""}: "${relato.trim().slice(0, 300)}"`); return ok({ agente: true, reembolso_obs: true }); }
              }
              const { data: eqRaw } = await db.rpc("crm_agente_equipe" as never, { p_token: k, p_telefone: body.phone } as never);
              const acao = await interpretarAgente(relato, ia, Array.isArray(eqRaw) ? (eqRaw as string[]) : []);
              if (!acao) { await responder("Não identifiquei o cliente nem o colega. Ex.: \"Visitei o Condomínio Aurora, síndico pediu proposta para sexta\"."); return ok({ agente: true }); }
              const { data: rx, error: eX } = await db.rpc("crm_agente_executar" as never, { p_token: k, p_telefone: body.phone, p_dados: acao } as never);
              if (eX) throw eX;
              const r0 = rx as { cliente: string | null; titulo?: string | null; equipe?: string[]; equipe_emails?: string[]; novo: boolean; reuniao_id?: string | null; sala?: string | null; inicio?: string | null; presencial?: boolean; emails?: string[]; telefones?: string[] };
              const fmt = (v: string) => new Date(v).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
              const interna = !r0.cliente;
              const eq = r0.equipe ?? [];
              const linhas = interna ? [`✅ Reunião com a equipe (${eq.join(", ")}) — nada foi cadastrado como cliente.`]
                : [`✅ Registrado no CRM de *${r0.cliente}*${r0.novo ? " (novo Lead cadastrado no Kanban — complete o CNPJ no Hub)" : ""}.`];
              if (!interna && eq.length) linhas.push(`👤 Equipe na agenda: ${eq.join(", ")}`);
              if (r0.reuniao_id && r0.inicio && r0.sala) {
                const emails = interna ? (r0.equipe_emails ?? []) : r0.emails ?? [], fones = interna ? [] : r0.telefones ?? [];
                const pend: Pend = { id: r0.reuniao_id, titulo: r0.titulo ?? `${r0.presencial ? "Visita" : "Reunião online"}: ${r0.cliente}`, inicio: r0.inicio, sala: r0.sala, video: true, modalidade: r0.presencial ? "presencial" : "online", local: r0.presencial ? r0.cliente : null, duracao_min: 60,
                  convidados: [...emails.map((e, i) => ({ email: e, telefone: i === 0 ? fones[0] ?? "" : "" })), ...(emails.length ? [] : fones.slice(0, 1).map((f) => ({ email: "", telefone: f })))] };
                linhas.push(`📅 *${interna ? "Reunião interna" : r0.presencial ? "Visita" : "Reunião online"} agendada no Planner*: ${fmt(r0.inicio)} (60 min)${interna ? " — já está na agenda dos colegas" : ""}`);
                if (acao.convidados_nome) linhas.push(`👥 Convidados: ${acao.convidados_nome}`);
                if (!r0.presencial) linhas.push(`🔗 Sala: ${linkSala(r0.sala)}`);
                if (acao.enviar_convite) linhas.push(await enviarConvite(pend, acao.enviar_convite));
                else linhas.push("", interna ? "Quer enviar também o convite com o link?" : "Quer enviar o convite ao cliente?", `1️⃣ Por e-mail${emails[0] ? ` (${emails.join(", ")})` : ""}`, `2️⃣ Por WhatsApp${fones[0] ? ` (${fones[0]})` : " (te mando o texto para repassar)"}`, "3️⃣ Não enviar agora");
              } else if (acao.proxima_acao_em) {
                linhas.push(`📌 Próxima ação: ${acao.proxima_acao_tipo ?? "Retorno"} em ${fmt(acao.proxima_acao_em)}`);
              }
              await responder(linhas.join("\n"));
            } catch (e) {
              console.error("zapi-webhook agente", e);
              await responder("Não consegui registrar agora. Tente novamente em instantes.");
            }
            return ok({ agente: true });
          }
        }

        // Linha exclusiva de notificações: respostas (ex.: auto-resposta de fornecedor) não abrem atendimento nem robô.
        const { data: fin } = await db.rpc("instancia_finalidade", { p_token: k });
        if (String(fin ?? "") === "notificacoes") return ok({ ignorada: true, motivo: "notificacoes" });

        // Resposta à pesquisa de satisfação: grava a nota no atendimento encerrado, agradece e NÃO abre novo atendimento.
        const notaCsat = tipo === "texto" ? (lr?.selectedRowId && /^[0-5]$/.test(texto) && /⭐/.test(String(lr.title ?? "")) ? notaDaLinha(texto) : detectarNota(texto)) : null;
        if (notaCsat !== null) {
          // Estrelas (toque em "Avaliar" ou texto com ⭐) só podem ser da pesquisa; número solto pode ser opção de menu.
          const explicita = ehRespostaDaPesquisa(texto, lr?.title);
          // Mensagem citada na resposta: quando é a da pesquisa, aponta o protocolo exato.
          const ref = raw0["referenceMessageId"];
          const referencia = typeof ref === "string" && ref && ref.length <= 200 ? ref : null;
          const base = { p_token: k, p_telefone: body.phone, p_nota: notaCsat, p_texto: lr?.title || texto, p_externo: body.messageId ?? null };
          const faltando = (e: { message: string } | null) => !!e && /function|schema cache/i.test(e.message);
          let { data: av, error: eAv } = await db.rpc("csat_webhook_avaliar_v2" as never, { ...base, p_referencia: referencia, p_explicita: explicita } as never);
          // Banco sem o script novo: usa a regra anterior; sem ela, a mais antiga só para respostas com estrelas.
          if (faltando(eAv)) ({ data: av, error: eAv } = await db.rpc("csat_webhook_avaliar_suporte" as never, base as never));
          if (faltando(eAv) && explicita) ({ data: av, error: eAv } = await db.rpc("csat_webhook_avaliar" as never, base as never));
          if (eAv) console.error("zapi-webhook csat", eAv.message);
          const a = av as { avaliado?: boolean; duplicada?: boolean; sem_atendimento?: boolean; atendimento_id?: string; telefone?: string; mensagem?: string; mensagem_id?: string; instancia?: Record<string, unknown> } | null;
          if (a?.avaliado && !a.sem_atendimento) {
            if (!a.duplicada && a.mensagem && a.instancia) {
              try {
                await dispararMensagem({ instancia: a.instancia, mensagemId: a.mensagem_id, atendimentoId: a.atendimento_id, telefone: a.telefone ?? body.phone, texto: a.mensagem });
              } catch (e) { console.error("zapi-webhook csat envio", e); }
            }
            return ok({ avaliacao: notaCsat });
          }
          // Resposta da pesquisa (lista de estrelas ou texto com ⭐): nunca reinicia o robô nem reabre atendimento.
          if (explicita) {
            console.error("zapi-webhook csat: avaliação com estrelas sem protocolo encerrado para gravar");
            // Mesmo sem achar o chamado, agradece para o cliente não ficar sem resposta.
            if (a?.mensagem && a.instancia) {
              try { await dispararMensagem({ instancia: a.instancia, telefone: a.telefone ?? body.phone, texto: a.mensagem, mensagemId: null, atendimentoId: null }); }
              catch (e) { console.error("zapi-webhook csat envio", e); }
            }
            return ok({ avaliacao: notaCsat, registrada: false });
          }
        }

        // Cortesia logo após o encerramento ("igualmente", "obrigado"): registra no chamado encerrado, sem abrir outro nem acionar o robô.
        if (tipo === "texto" && ehCortesia(texto)) {
          const { data: cz, error: eC } = await db.rpc("atendimento_cortesia_pos_encerramento" as never, {
            p_token: k, p_telefone: body.phone, p_texto: texto, p_externo: body.messageId ?? null,
          } as never);
          if (eC && !/function|schema cache/i.test(eC.message)) console.error("zapi-webhook cortesia", eC.message);
          if (cz === true) return ok({ cortesia: true });
        }

        const { data, error } = await db.rpc("fluxo_webhook_receber", {
          p_token: k, p_telefone: body.phone, p_nome: body.senderName || body.chatName || "",
          p_texto: texto, p_tipo: tipo, p_midia: midia, p_externo: body.messageId ?? null,
        });
        if (error) {
          console.error("zapi-webhook receber", error.message);
          return new Response("Erro ao registrar", { status: 500 });
        }
        const r = data as Recebido;
        // Mensagem do cliente gravada: os gatilhos do banco já enfileiraram o push; envia agora (app fechado).
        await enviarPushPendentes().catch((e: unknown) => console.error("zapi-webhook push", e));
        // Lead do SDR respondeu: encerra a sequência e marca como Qualificado (ignora se o banco não tiver a função).
        if (!r.interno) {
          const { error: eS } = await db.rpc("sdr_lead_respondeu" as never, { p_token: k, p_telefone: body.phone } as never);
          if (eS && !/function|schema cache/i.test(eS.message)) console.error("zapi-webhook sdr", eS.message);
        }
        // Foto do contato enviada pela Z-API (atualiza o cadastro; ignora se o banco não tiver a função).
        const raw = body as Record<string, unknown>;
        const foto = [raw["senderPhoto"], raw["photo"], raw["photoUrl"]].find((v) => typeof v === "string" && /^https?:\/\//.test(v)) as string | undefined;
        if (foto && r.atendimento_id && !r.interno) {
          const { error: eF } = await db.rpc("fluxo_webhook_foto", { p_token: k, p_atendimento: r.atendimento_id, p_foto: foto });
          if (eF) console.error("zapi-webhook foto", eF.message);
        }
        if (r.duplicada || r.interno || !r.fluxo) return ok();
        const feito = await conduzirFluxo({ db, k, recebido: { ...r, fluxo: r.fluxo }, texto, tipo, telefone: body.phone, nome: body.senderName || body.chatName || "" });
        // Chamado pode ter entrado na fila neste passo: envia o aviso à equipe.
        await enviarPushPendentes().catch((e: unknown) => console.error("zapi-webhook push fila", e));
        return ok(feito);
      },
    },
  },
});
