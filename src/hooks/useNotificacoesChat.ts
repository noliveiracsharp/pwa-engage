import { consultaPorProcedure } from "@/lib/consulta-rpc";
import { useEffect, useRef } from "react";
import { useAuth } from "@/hooks/useAuth";
import { deveNotificar, type VinculoPerfilKanban } from "@/lib/kanban-acesso";
import { supabase } from "@/integrations/supabase/client";
import { pick, type Row } from "@/lib/row";
import { A, M, nomePessoa } from "@/lib/atendimentos";
import { toast } from "sonner";
import { tocarSom } from "@/lib/som-notificacao";
import { adicionarAviso } from "@/lib/avisos";
import { criarControleAvisosFila, estaAguardando } from "@/lib/atendimentos-alerta";


/** Pede permissão e mostra notificação nativa quando chega mensagem de cliente com a aba oculta. */
export function useNotificacoesChat() {
  const { usuario, isMaster, empresa } = useAuth();
  const ctx = useRef({ usuario, isMaster });
  ctx.current = { usuario, isMaster };
  const vinculos = useRef<VinculoPerfilKanban[] | null>(null);
  const uid = String(usuario?.["id"] ?? "");
  const empresaId = String(empresa?.["id"] ?? "");
  useEffect(() => {
    vinculos.current = null;
    const avisados = criarControleAvisosFila();
    let ativo = true;
    async function carregarVinculos() {
      if (isMaster) return;
      const { data, error } = await consultaPorProcedure(supabase, "perfil_kanban" as never, () => supabase.from("perfil_kanban" as never)).select("kanban_nome_id, perfil_id");
      if (ativo && !error) vinculos.current = ((data ?? []) as Row[]).map((r) => ({ kanban_nome_id: String(r["kanban_nome_id"]), perfil_id: String(r["perfil_id"]) }));
    }
    void carregarVinculos();
    if (typeof window === "undefined" || !uid) return;
    const temNotificacao = "Notification" in window;
    if (temNotificacao && Notification.permission === "default") void Notification.requestPermission();

    const channel = supabase
      .channel("atendeai-notificacoes")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "atendimentos_mensagem" }, async (payload) => {
        const m = payload.new as Row;
        if (String(m["remetente_tipo"] ?? "").toLowerCase() !== "cliente" || m["msg_interna"] === true) return;
        let nome = "Cliente";
        const atId = pick(m, M.atendimento);
        if (!atId) return;
        {
          const { data: at } = await supabase.rpc("fn_atendimentos_aviso" as never, { p_atendimento_id: atId } as never);
          if (!ativo || !at || String((at as Row)["empresa_id"] ?? "") !== empresaId) return; // sem acesso a esse atendimento (outra empresa/equipe)
          // Conversa ainda com o robô/IA: ninguém da equipe precisa ser avisado.
          if (String(pick(at as Row, A.modo) ?? "").toUpperCase() === "IA") return;
          const { usuario: u, isMaster: master } = ctx.current;
          if (!master && vinculos.current === null) {
            const { data: vs } = await consultaPorProcedure(supabase, "perfil_kanban" as never, () => supabase.from("perfil_kanban" as never)).select("kanban_nome_id, perfil_id");
            vinculos.current = ((vs ?? []) as Row[]).map((r) => ({ kanban_nome_id: String(r["kanban_nome_id"]), perfil_id: String(r["perfil_id"]) }));
          }
          const s = (x: unknown) => (x === undefined || x === null || x === "" ? null : String(x));
          if (!deveNotificar({
            kanbanId: s(pick(at as Row, A.kanban)),
            responsavelId: s(pick(at as Row, A.responsavel)),
            usuarioId: s(pick(u, ["id"])),
            perfilId: s(pick(u, ["perfil_id", "id_perfil"])),
            vinculos: vinculos.current ?? [],
            isMaster: master,
          })) return;
          const p = (at as Row)["_pessoa"];
          if (p) nome = nomePessoa(p as Row);
        }
        const corpo = String(pick(m, M.texto) ?? "") || "Nova mensagem";
        const curto = corpo.length > 120 ? `${corpo.slice(0, 117)}…` : corpo;
        adicionarAviso({ tipo: "cliente", titulo: `Mensagem de ${nome}`, texto: curto, link: "/atendimentos" });
        tocarSom("cliente");
        toast(`Nova mensagem de ${nome}`, {
          description: curto,
          duration: 8000,
          action: window.location.pathname.startsWith("/atendimentos") ? undefined : { label: "Abrir", onClick: () => { window.location.href = "/atendimentos"; } },
        });
        if (!temNotificacao || !(document.hidden || !document.hasFocus()) || Notification.permission !== "granted") return;
        const n = new Notification(nome, { body: curto, icon: "/icon-192.png", tag: String(atId ?? "") });
        n.onclick = () => {
          window.focus();
          n.close();
        };
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "atendimentos" }, async (payload) => {
        const at = payload.new as Row | undefined;
        const antes = (payload.old ?? {}) as Row;
        if (!ativo || !at || String((at as Row)["empresa_id"] ?? "") !== empresaId) return;
        const id = String(at["id"] ?? "");
        if (!estaAguardando(at)) { avisados.saiu(id); return; }
        // Só avisa quando o chamado acabou de entrar na fila (novo ou vindo de outro estado).
        if (payload.eventType === "UPDATE" && "usuario_responsavel_id" in antes && estaAguardando({ ...at, ...antes })) return;
        if (vinculos.current === null) await carregarVinculos();
        const { usuario: u, isMaster: master } = ctx.current;
        const s = (x: unknown) => (x === undefined || x === null || x === "" ? null : String(x));
        if (!deveNotificar({
          kanbanId: s(pick(at, A.kanban)), responsavelId: null,
          usuarioId: s(pick(u, ["id"])), perfilId: s(pick(u, ["perfil_id", "id_perfil"])),
          vinculos: vinculos.current ?? [], isMaster: master,
        })) return;
        if (!ativo || !avisados.reservar(id)) return;
        const proto = String(at["protocolo"] ?? "");
        const texto = `Chamado ${proto} aguardando atendente`.replace("  ", " ");
        adicionarAviso({ tipo: "cliente", titulo: "Novo chamado na fila", texto, link: "/atendimentos" });
        tocarSom("cliente");
        toast("Novo chamado aguardando", { description: texto, duration: 10000, action: window.location.pathname.startsWith("/atendimentos") ? undefined : { label: "Abrir", onClick: () => { window.location.href = "/atendimentos"; } } });
        if (temNotificacao && Notification.permission === "granted" && (document.hidden || !document.hasFocus())) {
          const n = new Notification("Novo chamado aguardando", { body: texto, icon: "/icon-192.png", tag: `fila-${id}` });
          n.onclick = () => { window.focus(); window.location.href = "/atendimentos"; n.close(); };
        }
      })
      .subscribe();
    return () => {
      ativo = false;
      void supabase.removeChannel(channel);
    };
  }, [uid, empresaId, isMaster]);
}
