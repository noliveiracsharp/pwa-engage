import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/integrations/supabase/client";
import { ehRespostaAutomatica } from "@/lib/instancia-finalidade";
import { extrairTagAcesso, noDoAtalho } from "@/lib/qr-direto";
import { detectarComando, mensagemComando } from "@/lib/comandos-fluxo";
import { dispararMensagem } from "@/lib/atendimentos-envio";
import { executarExterno } from "@/lib/fluxos-externo";
import { executarFluxo, agruparCampos, proximoNoId, type ConexaoFluxo, type EstadoExec, type NoFluxo } from "@/lib/fluxos-motor";

/** Cliente do banco para os recebimentos públicos (sem sessão de usuário). */
export function clienteBanco() {
  return createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, storage: undefined },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (h.get("Authorization") === `Bearer ${SUPABASE_PUBLISHABLE_KEY}`) h.delete("Authorization");
        h.set("apikey", SUPABASE_PUBLISHABLE_KEY);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}

/** O que o banco devolve ao registrar a mensagem do cliente (WhatsApp ou chat do site). */
export type Recebido = {
  duplicada?: boolean;
  interno?: boolean;
  protocolo?: string | null;
  atendimento_id: string;
  telefone: string;
  instancia: Record<string, unknown>;
  fluxo: { id: string; nos: NoFluxo[]; conexoes: ConexaoFluxo[] } | null;
  execucao: ({ id: string } & EstadoExec) | null;
};

export type ConducaoFluxo = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: SupabaseClient<any, any, any>;
  /** Chave de recebimento da instância (webhook_token): autoriza as ações no atendimento. */
  k: string;
  recebido: Recebido & { fluxo: NonNullable<Recebido["fluxo"]> };
  texto: string;
  tipo: string;
  /** Telefone e nome como chegaram do canal. */
  telefone: string;
  nome: string;
};

/**
 * Conduz a conversa pelo fluxo: roda o motor, grava e entrega as respostas e aplica as ações
 * (fila, etapa, campos, encerramento). Único caminho para WhatsApp e chat do site.
 */
export async function conduzirFluxo(p: ConducaoFluxo): Promise<Record<string, unknown>> {
  const { db, k, texto, tipo } = p;
  const r: Recebido & { fluxo: NonNullable<Recebido["fluxo"]> } = { ...p.recebido };
  const soBanco = String(r.instancia["tipo"] ?? "") === "chat";
  // Auto-resposta comercial (ex.: fornecedor) em conversa nova: registra, mas não aciona o robô.
  if (!r.execucao && tipo === "texto" && ehRespostaAutomatica(texto)) return { robo: false, motivo: "auto_resposta" };

  const faltaFuncao = (e: { message?: string } | null | undefined) => !!e && /function|schema cache|does not exist/i.test(e.message ?? "");
  const acao = async (nome: string, dados: Record<string, unknown>): Promise<{ data: unknown }> => {
    try {
      return await acaoBruta(nome, dados);
    } catch (e) {
      // Banco sem as funções novas (script não executado): usa as ações antigas para o fluxo não parar.
      if (!faltaFuncao(e as { message?: string })) throw e;
      if (nome === "campos") {
        for (const [chave, valor] of Object.entries((dados["campos"] ?? {}) as Record<string, string>)) {
          await acaoBruta("campo", { chave, valor });
        }
        return { data: null };
      }
      if (nome === "fila" || nome === "modo") {
        if (dados["etapa_id"]) await acaoBruta("etapa", { etapa_id: dados["etapa_id"], prioridade: dados["prioridade"] ?? null }).catch((x: unknown) => console.error("zapi-webhook etapa legado", x));
        const { data: d2, error: e2 } = await db.rpc("fluxo_webhook_acao", { p_token: k, p_atendimento: r.atendimento_id, p_acao: "modo", p_dados: { modo: "Humano" } });
        if (e2) throw e2;
        return { data: d2 };
      }
      throw e;
    }
  };
  const acaoBruta = async (nome: string, dados: Record<string, unknown>) => {
    // Só a ação "fila" escolhe etapa; "modo Humano" (transbordo) mantém a etapa que o fluxo já definiu.
    const resposta = nome === "fila"
    ? await db.rpc("fluxo_webhook_fila" as never, { p_token: k, p_atendimento: r.atendimento_id, p_dados: dados } as never)
    : nome === "campos"
    ? await db.rpc("fluxo_webhook_campos" as never, { p_token: k, p_atendimento: r.atendimento_id, p_campos: dados["campos"] } as never)
    : nome === "encerrar"
    ? db.rpc("atendimento_webhook_encerrar" as never, { p_token: k, p_atendimento: r.atendimento_id } as never)
    : db.rpc("fluxo_webhook_acao", { p_token: k, p_atendimento: r.atendimento_id, p_acao: nome, p_dados: dados });
    const resultado = await resposta;
    if (resultado.error) throw resultado.error;
    if ((resultado.data as { ok?: boolean } | null)?.ok === false) throw new Error(`Ação ${nome} não aplicada`);
    return resultado;
  };

  // Comandos globais (#atendente, #sair; #inicio reinicia abaixo): valem em qualquer etapa.
  const cfgCmd = (r.fluxo.nos ?? []).find((n) => (n.data?.tipo ?? n.type) === "gatilho")?.data ?? {};
  const comando = tipo === "texto" ? detectarComando(texto, cfgCmd) : null;
  if (comando === "atendente" || comando === "sair") {
    const txt = mensagemComando(comando, cfgCmd);
    const { data: m } = await acao("mensagem", { texto: txt });
    const mid = (m as { id?: string } | null)?.id;
    try {
      await dispararMensagem({ instancia: r.instancia, mensagemId: mid, atendimentoId: r.atendimento_id, telefone: r.telefone, texto: txt });
      if (mid) await acao("status_envio", { id: mid, status: "enviado" });
    } catch (e) {
      console.error("zapi-webhook comando", e);
      if (mid) await acao("status_envio", { id: mid, status: "falha" });
    }
    if (comando === "atendente") {
      const etapa = String(cfgCmd["atendente_etapa_id"] ?? "");
      await acao("fila", { etapa_id: etapa, quadro_id: String(cfgCmd["atendente_quadro_id"] ?? "") });
    } else {
      await acao("encerrar", {});
    }
    await acao("execucao", { id: r.execucao?.id ?? null, fluxo_id: r.fluxo.id, no_atual: null, status: comando === "atendente" ? "transbordo" : "finalizado", variaveis: r.execucao?.variaveis ?? {} });
    return { comando };
  }
  if (comando === "inicio" && r.execucao) r.execucao = { ...r.execucao, no_atual: null, status: "ativo" };


  // Atalho "#tag": entra no fluxo pelo bloco "Mover no Kanban" da tag (pula o menu inicial).
  // Sem bloco correspondente no fluxo, apenas move para o Kanban e passa para humano.
  // Vale também com conversa em andamento: a #tag é intenção explícita do cliente.
  const tag = tipo === "texto" ? extrairTagAcesso(texto) : null;
  let entradaAtalho: string | null = null;
  if (tag) {
    const { data: etapaId } = await db.rpc("fluxo_webhook_rota", { p_token: k, p_tag: tag });
    entradaAtalho = noDoAtalho(r.fluxo.nos ?? [], tag, etapaId ? String(etapaId) : null);
    if (!entradaAtalho) {
      // Atalho personalizado em outro fluxo da empresa (ex.: #comercial no fluxo da Oferta).
      const { data: todos, error: eT } = await db.rpc("fluxo_webhook_fluxos" as never, { p_token: k } as never);
      if (eT && !/function|schema cache/i.test(eT.message)) console.error("zapi-webhook atalhos", eT.message);
      for (const f of ((todos ?? []) as Array<NonNullable<Recebido["fluxo"]> & { ativo?: boolean | null }>)) {
        if (f.ativo === false) continue;
        const no = noDoAtalho((f.nos ?? []).filter((n) => (n.data?.tipo ?? n.type) === "kanban" && String(n.data?.["atalho"] ?? "")), tag, null);
        if (no) { r.fluxo = { id: f.id, nos: f.nos, conexoes: f.conexoes }; entradaAtalho = no; break; }
      }
    }
    if (entradaAtalho) r.execucao = r.execucao ? { ...r.execucao, no_atual: null, status: "ativo" } : null;
    if (!entradaAtalho && etapaId) {
      await acao("fila", { etapa_id: etapaId });
      return { robo: false, motivo: "atalho_kanban", tag };
    }
  }

  const textoMotor = tipo === "texto" ? texto : texto || tipo;
  let fluxoAtual = r.fluxo;
  // Dados do contato sempre disponíveis no fluxo: {{telefone}}, {{nome}}, {{protocolo}}.
  const contato = {
    protocolo: r.protocolo ?? "",
    telefone: String(r.telefone || p.telefone || "").replace(/\D/g, ""),
    nome: p.nome,
  };
  const estadoIni = entradaAtalho
    ? { ...(r.execucao ?? {}), no_atual: entradaAtalho, status: "ativo" as const, variaveis: { ...(r.execucao?.variaveis ?? {}), ...contato, atalho: tag ?? "" } }
    : r.execucao
    ? { ...r.execucao, variaveis: { ...contato, ...(r.execucao.variaveis ?? {}), protocolo: contato.protocolo, telefone: contato.telefone } }
    : { no_atual: entradaAtalho, status: "ativo" as const, variaveis: tag ? { ...contato, atalho: tag } : contato };
  const executarSeguro = (p: Parameters<typeof executarFluxo>[0]): ReturnType<typeof executarFluxo> => {
    try { return executarFluxo(p); }
    catch (e) {
      console.error("zapi-webhook motor", e);
      return { acoes: [{ tipo: "modo", modo: "Humano" }], estado: { no_atual: null, status: "transbordo", variaveis: { ...contato } } };
    }
  };
  let res = executarSeguro({ nos: fluxoAtual.nos ?? [], conexoes: fluxoAtual.conexoes ?? [], estado: estadoIni, texto: textoMotor });
  const acoes = [...res.acoes];
  // Blocos externos (HTTP/JavaScript) e "Executar outro fluxo" (limite evita laço).
  for (let passos = 0; (res.subfluxo || res.externo) && passos < 20; passos++) {
    if (res.externo) {
      const no = res.externo.no;
      const ext = await executarExterno(no, res.estado.variaveis);
      if (ext.erro) console.error("zapi-webhook bloco", no.id, ext.erro);
      if (ext.mensagem) acoes.push({ tipo: "mensagem", texto: ext.mensagem });
      for (const c of ext.campos ?? []) acoes.push({ tipo: "campo", chave: c.chave, valor: c.valor });
      const prox = proximoNoId(fluxoAtual.conexoes ?? [], no.id, ext.saida);
      if (!prox) {
        // IA respondeu e não há próximo bloco: aguarda a próxima pergunta no mesmo bloco.
        const continua = (no.data?.tipo ?? no.type) === "ia" && ext.saida === "respondeu";
        res = { acoes: [], estado: { no_atual: continua ? no.id : null, status: continua ? "aguardando" : "finalizado", variaveis: ext.variaveis } };
        break;
      }
      res = executarSeguro({
        nos: fluxoAtual.nos ?? [], conexoes: fluxoAtual.conexoes ?? [],
        estado: { no_atual: prox, status: "ativo", variaveis: ext.variaveis }, texto: textoMotor,
      });
      acoes.push(...res.acoes);
      continue;
    }
    const { data: sub } = await db.rpc("fluxo_webhook_subfluxo", { p_token: k, p_fluxo: res.subfluxo });
    const f = sub as Recebido["fluxo"];
    if (!f) break;
    fluxoAtual = f;
    res = executarSeguro({
      nos: f.nos ?? [], conexoes: f.conexoes ?? [],
      estado: { no_atual: null, status: "ativo", variaveis: res.estado.variaveis }, texto: textoMotor,
    });
    acoes.push(...res.acoes);
  }
  const estado = res.estado;

  // Fluxo começando agora: a conversa passa a ser do robô até um transbordo.
  if (!r.execucao) await acao("modo", { modo: "IA" });

  for (const a of agruparCampos(acoes)) {
    try {
      if (a.tipo === "mensagem") {
        if (!a.texto.trim() && a.lista?.opcoes?.length) a.texto = a.lista.titulo || "Escolha uma opção:";
        if (!a.texto.trim() && !a.midiaUrl) continue;
        const base = a.lista ? [a.texto, ...a.lista.opcoes.map((o, i) => `${i + 1}. ${o}`)].filter(Boolean).join("\n") : a.texto;
        // Chat do site: nada é enviado para fora, então o anexo segue como link dentro da própria mensagem.
        const gravado = soBanco && a.midiaUrl ? [base, a.midiaUrl].filter(Boolean).join("\n") : base || a.nomeArquivo || a.midiaTipo || "";
        const { data: m } = await acao("mensagem", { texto: gravado, ...(a.midiaUrl ? { midia_url: a.midiaUrl, tipo: a.midiaTipo } : {}) });
        const mid = (m as { id?: string } | null)?.id;
        try {
          const zid = await dispararMensagem({ instancia: r.instancia, mensagemId: mid, atendimentoId: r.atendimento_id, telefone: r.telefone, texto: a.texto, midiaUrl: a.midiaUrl, tipo: a.midiaTipo, nomeArquivo: a.nomeArquivo, lista: a.lista });
          if (mid) await acao("status_envio", { id: mid, status: "enviado" });
          if (mid && typeof zid === "string") {
            const { error: eV } = await db.rpc("zapi_webhook_vincular" as never, { p_token: k, p_mensagem: mid, p_zapi: zid } as never);
            if (eV && !/function|schema cache/i.test(eV.message)) console.error("zapi-webhook vincular", eV.message);
          }
        } catch (e) {
          console.error("zapi-webhook envio", e);
          if (mid) await acao("status_envio", { id: mid, status: "falha" });
        }
      } else if (a.tipo === "atraso") {
        await new Promise((res) => setTimeout(res, a.segundos * 1000));
      } else if (a.tipo === "etapa") {
        await acao("etapa", { etapa_id: a.etapa_id, prioridade: a.prioridade ?? null });
      } else if (a.tipo === "fila") {
        await acao("fila", { quadro_id: a.quadro_id, etapa_id: a.etapa_id, prioridade: a.prioridade });
      } else if (a.tipo === "modo") {
        await acao("modo", { modo: a.modo });
      } else if (a.tipo === "campo") {
        await acao("campo", { chave: a.chave, valor: a.valor });
      } else if (a.tipo === "campos") {
        await acao("campos", { campos: a.campos });
      } else if (a.tipo === "encerrar") {
        await acao("encerrar", {});
      }
    } catch (e) {
      console.error("zapi-webhook ação", a.tipo, e);
      // Uma ação que falha não pode congelar a conversa: segue com as demais
      // e, se era a transferência, garante ao menos o atendimento humano.
      if (a.tipo === "fila" || a.tipo === "modo" || a.tipo === "etapa") {
        await db.rpc("fluxo_webhook_acao", { p_token: k, p_atendimento: r.atendimento_id, p_acao: "modo", p_dados: { modo: "Humano" } })
          .then(({ error: eH }) => { if (eH) console.error("zapi-webhook humano", eH.message); });
      }
    }
  }

  // Rede de segurança: o fluxo terminou (ou não achou caminho, ex.: conversa aberta só com imagem/encaminhada)
  // sem transferir nem encerrar. Sem isso o chamado fica preso no robô e ninguém da equipe o vê.
  const entregou = acoes.some((a) => a.tipo === "fila" || a.tipo === "encerrar" || (a.tipo === "modo" && a.modo === "Humano"));
  const parou = estado.status === "finalizado" || estado.status === "transbordo" || (!estado.no_atual && estado.status !== "aguardando");
  if (!entregou && parou) {
    await db.rpc("fluxo_webhook_acao", { p_token: k, p_atendimento: r.atendimento_id, p_acao: "modo", p_dados: { modo: "Humano" } })
      .then(({ error: eH }) => { if (eH) console.error("zapi-webhook humano final", eH.message); });
  }

  if (fluxoAtual.id !== r.fluxo.id) {
    // Encerra a execução anterior e abre uma nova no fluxo para onde a conversa foi.
    if (r.execucao?.id) await acao("execucao", { id: r.execucao.id, no_atual: null, status: "finalizado", variaveis: estado.variaveis });
    await acao("execucao", { id: null, fluxo_id: fluxoAtual.id, ...estado });
  } else {
    await acao("execucao", { id: r.execucao?.id ?? null, fluxo_id: r.fluxo.id, ...estado });
  }
  return { acoes: acoes.length };
}
