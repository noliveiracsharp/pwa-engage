import { supabase } from "@/integrations/supabase/client";
import { rowId, text } from "@/lib/crud";
import { pick, type Row } from "@/lib/row";

const digitos = (v: unknown) => text(v).replace(/\D/g, "");

/** Só dígitos; adiciona 55 quando vier apenas DDD + número (10 ou 11 dígitos). */
export function sanitizarTelefone(v: unknown): string {
  const phone = digitos(v);
  return phone.length === 10 || phone.length === 11 ? `55${phone}` : phone;
}

/** Move o último link para o botão, sem descartar palavras ou quebras de linha. */
export function separarLink(texto: string): { mensagem: string; url: string | null } {
  const achados = texto.match(/https?:\/\/[^\s<>"']+/g);
  if (!achados?.length) return { mensagem: texto, url: null };
  const encontrado = achados[achados.length - 1]!;
  let url = encontrado.replace(/[.,;:!?]+$/, "");
  // Parênteses podem pertencer à URL; remova apenas os fechamentos externos.
  while (/[)\]}]$/.test(url)) {
    const fim = url.slice(-1);
    const inicio = fim === ")" ? "(" : fim === "]" ? "[" : "{";
    if (url.split(fim).length <= url.split(inicio).length) break;
    url = url.slice(0, -1).replace(/[.,;:!?]+$/, "");
  }
  const i = texto.lastIndexOf(encontrado);
  const mensagem = (texto.slice(0, i) + texto.slice(i + url.length))
    .trim();
  return { mensagem: mensagem || "Toque no botão abaixo.", url };
}

type Envio = {
  instancia: Row | undefined;
  mensagemId: unknown;
  atendimentoId: unknown;
  telefone: string;
  texto: string;
  midiaUrl?: string | undefined;
  tipo?: string | undefined;
  nomeArquivo?: string | undefined;
  /** ID da mensagem no WhatsApp que está sendo respondida (citação nativa). */
  responderA?: string | null | undefined;
  /** Lista interativa do WhatsApp (send-option-list); se recusada, vai como texto numerado. */
  lista?: { titulo: string; botao: string; opcoes: string[] } | undefined;
};

/** ID da mensagem devolvido pela Z-API (usado para confirmações de entrega/leitura). */
async function idZapi(r: Response): Promise<string | null> {
  const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  const v = j?.["messageId"] ?? j?.["id"] ?? j?.["zaapId"];
  return typeof v === "string" && v ? v : null;
}

/** Dispara a mensagem conforme o tipo_envio da instância. Retorna o ID da Z-API (ou true) se enviou. */
export async function dispararMensagem(e: Envio): Promise<string | true> {
  const inst = e.instancia;
  if (!inst) throw new Error("Instância não encontrada.");
  // Chat do site: a mensagem já está gravada e o widget a lê do banco.
  if (text(pick(inst, ["tipo"])) === "chat") return true;
  const tipoEnvio = text(pick(inst, ["tipo_envio"])) || "zapi_direto";
  const phone = sanitizarTelefone(e.telefone);
  if (!phone) throw new Error("Contato sem telefone.");

  if (tipoEnvio === "n8n_webhook") {
    const url = text(pick(inst, ["n8n_webhook_url"]));
    if (!url) throw new Error("URL do webhook n8n não configurada.");
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mensagem_id: e.mensagemId,
        atendimento_id: e.atendimentoId,
        telefone: phone,
        mensagem: e.texto,
        midia_url: e.midiaUrl ?? null,
        tipo: e.tipo ?? "texto",
        nome_arquivo: e.nomeArquivo ?? null,
        instancia: {
          id: rowId(inst),
          nome: pick(inst, ["nome"]),
          instance_id: pick(inst, ["instance_id"]),
          telefone: pick(inst, ["telefone", "numero"]),
        },
      }),
    });
    if (!r.ok) throw new Error(`Webhook respondeu ${r.status}`);
    return true;
  }

  const instanceId = text(pick(inst, ["instance_id"]));
  const token = text(pick(inst, ["token"]));
  if (!instanceId || !token) throw new Error("Instance ID ou token da Z-API não configurados.");
  const base = `https://api.z-api.io/instances/${instanceId}/token/${token}`;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const clientToken = text(pick(inst, ["client_token"]));
  if (clientToken) headers["Client-Token"] = clientToken;
  let endpoint = "send-text";
  let body: Row = { phone, message: e.texto };
  if (e.midiaUrl) {
    const t = e.tipo ?? "documento";
    if (t === "imagem") { endpoint = "send-image"; body = { phone, image: e.midiaUrl, caption: e.texto }; }
    else if (t === "audio") { endpoint = "send-audio"; body = { phone, audio: e.midiaUrl, waveform: true, delayTyping: 3 }; }
    else if (t === "video") { endpoint = "send-video"; body = { phone, video: e.midiaUrl, caption: e.texto }; }
    else {
      const ext = (e.nomeArquivo ?? e.midiaUrl).split(".").pop()?.split("?")[0] || "pdf";
      endpoint = `send-document/${ext}`; // a Z-API exige a extensão no caminho
      body = { phone, document: e.midiaUrl, ...(e.nomeArquivo ? { fileName: e.nomeArquivo } : {}), ...(e.texto?.trim() ? { caption: e.texto } : {}) };
    }
    if (e.responderA) body["messageId"] = e.responderA;
  } else if (e.lista?.opcoes.length) {
    const rl = await fetch(`${base}/send-option-list`, {
      method: "POST", headers,
      body: JSON.stringify({
        phone, message: e.texto || e.lista.titulo,
        optionList: {
          title: e.lista.titulo, buttonLabel: e.lista.botao,
          options: e.lista.opcoes.slice(0, 10).map((o, i) => ({ id: String(i + 1), title: o.slice(0, 24), description: o.length > 24 ? o.slice(24, 96) : "" })),
        },
      }),
    }).catch(() => null);
    if (rl?.ok) return (await idZapi(rl)) ?? true;
    body = { phone, message: [e.texto, ...e.lista.opcoes.map((o, i) => `${i + 1}. ${o}`)].filter(Boolean).join("\n") };
  } else if (e.responderA) {
    // Resposta citando: texto simples para manter a citação nativa no WhatsApp.
    body = { phone, message: e.texto, messageId: e.responderA };
  } else {
    // Link vira botão "Acesse"; se recusado, reenvia o texto original, sem perdas.
    const { mensagem, url } = separarLink(e.texto);
    if (url) {
      const rb = await fetch(`${base}/send-button-actions`, {
        method: "POST", headers,
        body: JSON.stringify({ phone, message: mensagem, buttonActions: [{ id: "1", type: "URL", url, label: "Acesse" }] }),
      }).catch(() => null);
      if (rb?.ok) return (await idZapi(rb)) ?? true;
      body = { phone, message: e.texto };
    }
  }
  // "digitando..." no WhatsApp do cliente antes do texto (1 a 4 s conforme o tamanho); áudio já mostra "gravando áudio...".
  if (endpoint === "send-text" && body["delayTyping"] === undefined) body["delayTyping"] = Math.min(4, Math.max(1, Math.round(String(body["message"] ?? "").length / 60)));
  const r = await fetch(`${base}/${endpoint}`, { method: "POST", headers, body: JSON.stringify(body) });
  if (!r.ok) {
    const detalhe = await r.text().catch(() => "");
    throw new Error(`Z-API respondeu ${r.status}${detalhe ? `: ${detalhe.slice(0, 200)}` : ""}`);
  }
  return (await idZapi(r)) ?? true;
}

/** Edita no WhatsApp uma mensagem de texto já enviada (Z-API send-text com editMessageId). */
export async function editarMensagemZapi(inst: Row | undefined, telefone: string, messageId: string, novoTexto: string) {
  if (!inst || text(pick(inst, ["tipo"])) === "chat") return true;
  const instanceId = text(pick(inst, ["instance_id"]));
  const token = text(pick(inst, ["token"]));
  if (!instanceId || !token) throw new Error("Instance ID ou token da Z-API não configurados.");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const clientToken = text(pick(inst, ["client_token"]));
  if (clientToken) headers["Client-Token"] = clientToken;
  const r = await fetch(`https://api.z-api.io/instances/${instanceId}/token/${token}/send-text`, {
    method: "POST", headers, body: JSON.stringify({ phone: sanitizarTelefone(telefone), message: novoTexto, editMessageId: messageId }),
  });
  if (!r.ok) throw new Error(await detalheZapi(r));
  return true;
}

async function detalheZapi(r: Response): Promise<string> {
  const corpo = await r.text().catch(() => "");
  return `Z-API respondeu ${r.status}${corpo ? `: ${corpo.slice(0, 200)}` : ""}`;
}

function baseZapi(inst: Row): { base: string; headers: Record<string, string> } {
  const instanceId = text(pick(inst, ["instance_id"]));
  const token = text(pick(inst, ["token"]));
  if (!instanceId || !token) throw new Error("Instance ID ou token da Z-API não configurados.");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const clientToken = text(pick(inst, ["client_token"]));
  if (clientToken) headers["Client-Token"] = clientToken;
  return { base: `https://api.z-api.io/instances/${instanceId}/token/${token}`, headers };
}

/** Apaga para todos no WhatsApp (Z-API DELETE /messages). owner=true quando a mensagem foi enviada por nós. */
export async function apagarMensagemZapi(inst: Row | undefined, telefone: string, messageId: string, owner = true) {
  if (!inst || text(pick(inst, ["tipo"])) === "chat") return true;
  const { base, headers } = baseZapi(inst);
  const qs = new URLSearchParams({ messageId, phone: sanitizarTelefone(telefone), owner: String(owner) });
  const r = await fetch(`${base}/messages?${qs.toString()}`, { method: "DELETE", headers });
  if (!r.ok) throw new Error(await detalheZapi(r));
  return true;
}

/** Reage (ou remove a reação, com emoji vazio) a uma mensagem no WhatsApp. */
export async function reagirMensagemZapi(inst: Row | undefined, telefone: string, messageId: string, emoji: string) {
  if (!inst || text(pick(inst, ["tipo"])) === "chat") return true;
  const { base, headers } = baseZapi(inst);
  const r = await fetch(`${base}/${emoji ? "send-reaction" : "send-remove-reaction"}`, {
    method: "POST", headers, body: JSON.stringify({ phone: sanitizarTelefone(telefone), messageId, ...(emoji ? { reaction: emoji } : {}) }),
  });
  if (!r.ok) throw new Error(await detalheZapi(r));
  return true;
}

export type Reacao = { emoji: string; origem: "cliente" | "equipe"; autor?: string | null; em?: string };

/** Uma reação por autor (como no WhatsApp): troca a anterior; emoji vazio remove. */
export function aplicarReacao(lista: unknown, r: Reacao): Reacao[] {
  const atual = (Array.isArray(lista) ? lista : []).filter((x): x is Reacao => !!x && typeof x === "object" && typeof (x as Reacao).emoji === "string");
  const chave = (x: Reacao) => `${x.origem}:${x.autor ?? ""}`;
  const resto = atual.filter((x) => chave(x) !== chave(r));
  return r.emoji ? [...resto, r] : resto;
}

/** Atualiza status_envio da mensagem e guarda o ID da Z-API para receber entregue/lido. */
export async function marcarEnvio(mensagemId: unknown, status: "enviado" | "falha", idWhatsApp?: string | true | null) {
  if (mensagemId == null) return;
  const dados: Record<string, unknown> = { status_envio: status };
  if (typeof idWhatsApp === "string") dados["message_id_zapi"] = idWhatsApp;
  const { error } = await supabase.from("atendimentos_mensagem").update(dados as never).eq("id", mensagemId as never);
  // Banco sem a coluna message_id_zapi: grava só o status.
  if (error && "message_id_zapi" in dados) {
    await supabase.from("atendimentos_mensagem").update({ status_envio: status } as never).eq("id", mensagemId as never);
  }
}
