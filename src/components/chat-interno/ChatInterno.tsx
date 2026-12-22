import { consultaPorProcedure } from "@/lib/consulta-rpc";
import { abrirArquivo } from "@/components/layout/VisualizadorArquivo";
import { comprimirImagem } from "@/lib/image-compress";
import { CitacaoNoBalao, FaixaResposta, lerCitacao, type Citacao } from "@/components/chat/Citacao";
import { UploadInfo } from "@/components/ui/upload-info";
import { Linkify } from "@/components/ui/linkify";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Check, CheckCheck, ArrowLeftRight, ArrowLeft, Maximize2, MessageSquare, Minimize2, Paperclip, Search, Send, Users, X, FileText, Loader2, Phone, Video, Mic, ClipboardList, Trash2, CornerUpLeft } from "lucide-react";
import { confirmar } from "@/components/layout/DialogoGlobal";
import { ChamadaFlutuante, duracao, novaSala, type Chamada } from "@/components/atendimentos/ChamadaFlutuante";

const CONVITE = "📞CONVITE|";
const ENCERRADA = "📞 Chamada encerrada";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { pick, type Row } from "@/lib/row";
import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { tocarSom } from "@/lib/som-notificacao";
import { adicionarAviso, EVT_ABRIR_CHAT } from "@/lib/avisos";
import { TarefasChat, NovaTarefa } from "@/components/chat-interno/TarefasChat";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { GerenciarGrupo } from "@/components/chat-interno/GerenciarGrupo";
import { tabelaLeitura } from "@/lib/procedures-lista";
import { lerPlanner } from "@/lib/planner-escopo";
import {
  contarNaoLidasAbas,
  escolherAbaInicial,
  formatarBadgeChat,
  ordenarAtendentesChat,
  ordenarGruposChat,
  type AbaChatInterno,
} from "@/lib/chat-interno-badges";

/** Chamada ativa fica fora dos componentes: fechar/reorganizar o chat não derruba a ligação. */
type ChamadaAtiva = Chamada & { canalId: string; empresaId: string; me: string; nome: string; titulo: string };
type EstadoChamada = { c: ChamadaAtiva | null; min: boolean; chat: boolean };
let estadoChamada: EstadoChamada = { c: null, min: false, chat: true };
const ouvintesChamada = new Set<() => void>();
function setEstadoChamada(p: Partial<EstadoChamada>) {
  estadoChamada = { ...estadoChamada, ...p };
  ouvintesChamada.forEach((f) => f());
}
function useChamadaAtiva() {
  return useSyncExternalStore((f) => { ouvintesChamada.add(f); return () => { ouvintesChamada.delete(f); }; }, () => estadoChamada, () => estadoChamada);
}
async function encerrarChamadaAtiva() {
  const c = estadoChamada.c;
  setEstadoChamada({ c: null, min: false });
  if (!c || !c.canalId) return;
  const fim = Date.now();
  const h = (t: number) => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  await supabase.from(TABLE).insert({
    empresa_id: c.empresaId, canal_id: c.canalId, remetente_id: c.me,
    mensagem: `${ENCERRADA}\nInício: ${h(c.inicio)} · Término: ${h(fim)} · Duração: ${duracao(fim - c.inicio)}`,
    anexos: [], lida_por: [c.me],
  });
}

/** Canal da conversa aberta no momento (para não notificar o que já está na tela). */
let canalAberto = "";

const TABLE = "chat_interno_mensagens";
type Sel = { tipo: "direto"; outro: Row } | { tipo: "grupo"; canal: Row };

async function meusCanais(me: string) {
  const { data, error } = await consultaPorProcedure(supabase, "chat_interno_participantes", () => supabase.from("chat_interno_participantes")).select("canal_id").eq("usuario_id", me);
  if (error) throw error;
  return ((data ?? []) as Row[]).map((r) => String(r["canal_id"]));
}

/** Localiza (ou cria) o canal direto entre dois usuários. */
export async function canalDireto(me: string, outroId: string, empresaId: string) {
  const mine = await meusCanais(me);
  if (mine.length) {
    const { data } = await consultaPorProcedure(supabase, "chat_interno_participantes", () => supabase.from("chat_interno_participantes")).select("canal_id").eq("usuario_id", outroId).in("canal_id", mine);
    const ids = ((data ?? []) as Row[]).map((r) => String(r["canal_id"]));
    if (ids.length) {
      const { data: c } = await consultaPorProcedure(supabase, "chat_interno_canais", () => supabase.from("chat_interno_canais")).select("id").eq("tipo", "direto").in("id", ids).limit(1);
      if (c?.[0]) return String((c[0] as Row)["id"]);
    }
  }
  const id = crypto.randomUUID();
  const { error } = await supabase.from("chat_interno_canais").insert({ id, empresa_id: empresaId, tipo: "direto", nome: null });
  if (error) throw error;
  const p = await supabase.from("chat_interno_participantes").insert([{ canal_id: id, usuario_id: me }, { canal_id: id, usuario_id: outroId }]);
  if (p.error) throw p.error;
  return id;
}

function iniciais(nome: string) {
  return nome.split(" ").filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "U";
}

/** Lista de quem leu (aceita array, texto JSON ou nulo). */
function leitoresDe(m: Row): string[] {
  let v = m["lida_por"];
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { v = []; } }
  return Array.isArray(v) ? v.map(String) : [];
}

function hora(v: unknown) {
  const d = new Date(String(v ?? ""));
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

/** Chat interno da equipe: botão no menu lateral + janela flutuante. */
export function ChatInterno({ sidebarOpen, onAbrir, condominioId }: { sidebarOpen: boolean; onAbrir?: (() => void) | undefined; condominioId?: string | undefined }) {
  const { usuario } = useAuth();
  const me = String(pick(usuario, ["id"]) ?? "");
  // Chat do condomínio: conversas ficam no condomínio, sem tarefas, só moradores e equipe com opt-in.
  const condo = !!condominioId;
  const empresaId = condominioId || String(pick(usuario, ["empresa_id", "id_empresa"]) ?? "");
  const [open, setOpen] = useState(false);
  // Modo acoplado: o chat vira coluna lateral e empurra o conteúdo (só desktop).
  const [expanded, setExpanded] = useState(false);
  const [lado, setLado] = useState<"direita" | "esquerda">("direita");
  const [dockEl, setDockEl] = useState<HTMLElement | null>(null);
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    const v = localStorage.getItem("chat-dock");
    if (v === "direita" || v === "esquerda") { setLado(v); setExpanded(true); }
    const mq = window.matchMedia("(min-width: 768px)");
    const f = () => setDesktop(mq.matches);
    f(); mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, []);
  useEffect(() => {
    localStorage.setItem("chat-dock", expanded ? lado : "");
    setDockEl(document.getElementById(`chat-dock-${lado}`));
  }, [expanded, lado]);
  const ativa = useChamadaAtiva();
  const modoMeet: "off" | "chat" | "oculto" = !ativa.c || ativa.min ? "off" : ativa.chat && open ? "chat" : "oculto";
  const setModoMeet = (_: "off" | "chat" | "oculto") => {};
  const acoplado = expanded && desktop && !!dockEl;
  const [busca, setBusca] = useState("");
  const [sel, setSel] = useState<Sel | null>(null);
  const [aba, setAba] = useState<AbaChatInterno>("atendentes");
  const [criando, setCriando] = useState(false);
  const [gNome, setGNome] = useState("");
  const [gMembros, setGMembros] = useState<Set<string>>(new Set());
  const qc = useQueryClient();
  const [online, setOnline] = useState<Set<string>>(new Set());

  // Presença em tempo real por empresa.
  useEffect(() => {
    if (!me || !empresaId) return;
    const ch = supabase.channel(`chat_interno_presence:${empresaId}`, { config: { presence: { key: me } } });
    ch.on("presence", { event: "sync" }, () => setOnline(new Set(Object.keys(ch.presenceState()))))
      .subscribe((status) => {
        if (status === "SUBSCRIBED") void ch.track({ at: Date.now() });
      });
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [me, empresaId]);

  const { data: usuarios = [] } = useQuery({
    queryKey: ["chat-interno-usuarios", empresaId, condo],
    enabled: !!empresaId,
    queryFn: async () => {
      if (condo) {
        const { data, error } = await (supabase as any).rpc("cond_chat_participantes", { p_condominio: empresaId });
        if (error) throw error;
        return ((data ?? []) as Row[]).filter((u) => String(u["id"]) !== me);
      }
      const { data, error } = await tabelaLeitura("usuarios").eq("empresa_id", empresaId);
      if (error) throw error;
      return ((data ?? []) as Row[]).filter((u) => String(u["id"]) !== me && u["status"] !== false);
    },
  });

  const { data: grupos = [] } = useQuery({
    queryKey: ["chat-interno-grupos", me, empresaId],
    enabled: !!me,
    queryFn: async () => {
      const ids = await meusCanais(me);
      if (!ids.length) return [] as Row[];
      const { data, error } = await tabelaLeitura("chat_interno_canais").eq("tipo", "grupo").eq("empresa_id", empresaId).in("id", ids).order("nome");
      if (error) throw error;
      return (data ?? []) as Row[];
    },
  });

  const { data: tarefasChat = [] } = useQuery({
    queryKey: ["tarefas-usuarios", me, empresaId],
    enabled: !condo && !!me && !!empresaId,
    retry: false,
    queryFn: async () => {
      try {
        return await lerPlanner<Row[]>("fn_planner_tarefas", { p_empresa_id: empresaId, p_usuario_id: me });
      } catch {
        return [] as Row[];
      }
    },
  });

  // Mantém o badge de Tarefas atualizado mesmo quando a aba ainda não foi aberta.
  useEffect(() => {
    if (condo || !me || !empresaId) return;
    const ch = supabase
      .channel(`chat_interno_tarefas_badge:${me}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tarefas_usuarios" }, () => {
        void qc.invalidateQueries({ queryKey: ["tarefas-usuarios", me, empresaId] });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [condo, me, empresaId, qc]);

  const tarefasPendentes = useMemo(
    () => tarefasChat.filter((t) => String(t["responsavel_id"] ?? "") === me && t["status"] === "aguardando").length,
    [tarefasChat, me],
  );

  const [naoLidas, setNaoLidas] = useState<Record<string, number>>({});
  const [piscar, setPiscar] = useState(false);
  const ctxRef = useRef({ open, usuarios, grupos });
  ctxRef.current = { open, usuarios, grupos };

  // Escuta global de mensagens novas da equipe.
  useEffect(() => {
    if (!me) return;
    const ch = supabase
      .channel(`chat_interno_avisos:${me}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: TABLE }, async (payload) => {
        const m = payload.new as Row;
        const rem = String(m["remetente_id"] ?? "");
        const canal = String(m["canal_id"] ?? "");
        if (!rem || rem === me) return;
        const meus = await meusCanais(me);
        if (!meus.includes(canal)) return;
        const { open: aberto, usuarios: us, grupos: gs } = ctxRef.current;
        if (aberto && canalAberto === canal && !document.hidden) return;
        let grupo = gs.find((g) => String(g["id"]) === canal);
        if (!grupo) {
          // Grupo recém-criado pode ainda não estar no cache local: verifica o tipo do canal.
          const { data: canalInfo } = await consultaPorProcedure(supabase, "chat_interno_canais", () => supabase.from("chat_interno_canais"))
            .select("id,tipo,nome")
            .eq("id", canal)
            .limit(1);
          const info = (canalInfo?.[0] as Row | undefined);
          if (info && info["tipo"] === "grupo") {
            grupo = info;
            void qc.invalidateQueries({ queryKey: ["chat-interno-grupos", me, empresaId] });
          }
        }
        const autor = us.find((u) => String(u["id"]) === rem);
        const nomeAutor = String(pick(autor ?? {}, ["nome"], "Colega"));
        const chave = grupo ? canal : rem;
        setNaoLidas((n) => ({ ...n, [chave]: (n[chave] ?? 0) + 1 }));
        setPiscar(true);
        const bruto = String(m["mensagem"] ?? "");
        const ehChamada = bruto.startsWith(CONVITE);
        const txt = ehChamada ? "📞 Está te chamando para uma chamada" : bruto.startsWith(ENCERRADA) ? "Chamada encerrada" : bruto || "Enviou um anexo";
        const abrirConversa = () => {
          setOpen(true);
          if (grupo) setSel({ tipo: "grupo", canal: grupo });
          else if (autor) setSel({ tipo: "direto", outro: autor });
        };
        tocarSom("equipe");
        if (ehChamada) {
          // Toque de chamada repetido para chamar atenção mesmo com o sistema minimizado.
          let n = 0;
          const t = setInterval(() => { tocarSom("cliente"); if (++n >= 6 || !document.hidden && canalAberto === canal) clearInterval(t); }, 1500);
        }
        const titulo = ehChamada ? `📞 Chamada de ${nomeAutor}` : grupo ? `${nomeAutor} em ${String(grupo["nome"] ?? "Grupo")}` : `Mensagem de ${nomeAutor}`;
        adicionarAviso({
          tipo: "equipe",
          titulo: ehChamada ? titulo : `Chat: ${titulo}`,
          texto: txt.length > 120 ? `${txt.slice(0, 117)}…` : txt,
          chat: grupo ? { grupo: canal } : { usuario: rem },
        });
        toast(titulo, {
          description: txt.length > 100 ? `${txt.slice(0, 97)}…` : txt,
          duration: ehChamada ? 20000 : 8000,
          action: { label: ehChamada ? "Atender" : "Abrir", onClick: abrirConversa },
        });
        if (document.hidden && "Notification" in window && Notification.permission === "granted") {
          const notif = new Notification(titulo, {
            body: ehChamada ? "Toque para atender" : txt.slice(0, 120),
            icon: "/icon-192.png",
            tag: `interno-${canal}`,
            requireInteraction: ehChamada,
          });
          notif.onclick = () => { window.focus(); abrirConversa(); notif.close(); };
        }
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [me]);

  // Abrir conversa a partir da Central de Avisos.
  useEffect(() => {
    const fn = (e: Event) => {
      const d = (e as CustomEvent<{ grupo?: string; usuario?: string }>).detail ?? {};
      const { usuarios: us, grupos: gs } = ctxRef.current;
      setOpen(true);
      if (d.grupo) { const g = gs.find((x) => String(x["id"]) === d.grupo); if (g) setSel({ tipo: "grupo", canal: g }); }
      else if (d.usuario) { const u = us.find((x) => String(x["id"]) === d.usuario); if (u) setSel({ tipo: "direto", outro: u }); }
    };
    window.addEventListener(EVT_ABRIR_CHAT, fn);
    return () => window.removeEventListener(EVT_ABRIR_CHAT, fn);
  }, []);


  // Ao abrir uma conversa, zera as não lidas dela.
  useEffect(() => {
    if (!sel || !open) return;
    const chave = sel.tipo === "grupo" ? String(sel.canal["id"]) : String(sel.outro["id"]);
    setNaoLidas((n) => (n[chave] ? { ...n, [chave]: 0 } : n));
  }, [sel, open]);

  const contagens = useMemo(
    () => contarNaoLidasAbas({ naoLidas, usuarios, grupos, tarefasPendentes, condo }),
    [naoLidas, usuarios, grupos, tarefasPendentes, condo],
  );
  const totalNaoLidas = contagens.total;

  useEffect(() => {
    if (contagens.totalMensagens === 0) setPiscar(false);
  }, [contagens.totalMensagens]);

  useEffect(() => {
    if (condo && aba === "tarefas") setAba("atendentes");
  }, [condo, aba]);

  // O chat só fecha pelo botão de fechar (sem clique fora/ESC), para não derrubar chamadas.
  const painelRef = useRef<HTMLDivElement>(null);
  // Largura ajustável por arraste, lembrada no navegador.
  const [largura, setLargura] = useState(400);
  useEffect(() => { const v = Number(localStorage.getItem("chat-interno-largura")); if (v >= 320 && v <= 900) setLargura(v); }, []);
  function iniciarArraste(e: { preventDefault(): void; clientX: number }, bordaEsquerda: boolean) {
    e.preventDefault();
    const x0 = e.clientX, w0 = largura;
    let atual = w0;
    const mover = (ev: PointerEvent) => {
      const d = bordaEsquerda ? x0 - ev.clientX : ev.clientX - x0;
      atual = Math.max(320, Math.min(Math.min(900, window.innerWidth - 120), w0 + d));
      setLargura(atual);
    };
    const soltar = () => { window.removeEventListener("pointermove", mover); window.removeEventListener("pointerup", soltar); document.body.style.userSelect = ""; localStorage.setItem("chat-interno-largura", String(atual)); };
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", mover);
    window.addEventListener("pointerup", soltar);
  }
  const redimensionavel = modoMeet !== "chat" && modoMeet !== "oculto";
  const bordaEsquerda = acoplado && lado === "direita";
  const botaoRef = useRef<HTMLButtonElement>(null);

  /** Envia uma mensagem automática na conversa direta (avisos de tarefas). */
  const avisar = async (outroId: string, texto: string) => {
    const canal = await canalDireto(me, outroId, empresaId);
    await supabase.from(TABLE).insert({ empresa_id: empresaId, canal_id: canal, remetente_id: me, mensagem: texto, anexos: [], lida_por: [me] });
  };

  const criarGrupo = async () => {
    if (!gNome.trim() || !gMembros.size) { toast.error("Informe o nome e ao menos um participante."); return; }
    const id = crypto.randomUUID();
    const { error } = await supabase.from("chat_interno_canais").insert({ id, empresa_id: empresaId, tipo: "grupo", nome: gNome.trim() });
    if (error) { toast.error(error.message); return; }
    const p = await supabase.from("chat_interno_participantes").insert([me, ...gMembros].map((u) => ({ canal_id: id, usuario_id: u })));
    if (p.error) { toast.error(p.error.message); return; }
    setCriando(false);
    setGNome("");
    setGMembros(new Set());
    void qc.invalidateQueries({ queryKey: ["chat-interno-grupos", me] });
    toast.success("Grupo criado.");
  };

  const lista = useMemo(() => {
    const t = busca.trim().toLowerCase();
    const filtrados = usuarios.filter((u) => !t || String(pick(u, ["nome"], "")).toLowerCase().includes(t));
    return ordenarAtendentesChat(filtrados, online, naoLidas);
  }, [usuarios, busca, online, naoLidas]);

  const gruposOrdenados = useMemo(() => ordenarGruposChat(grupos, naoLidas), [grupos, naoLidas]);

  const alternarPainel = () => {
    setOpen((o) => {
      if (!o) {
        onAbrir?.();
        setAba((atual) => escolherAbaInicial({ ...contagens, condo, atual }));
      }
      return !o;
    });
    setPiscar(false);
  };

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            ref={botaoRef}
            type="button"
            onClick={alternarPainel}
            aria-label="Chat da equipe"
            className={cn(
              "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
              open && "bg-sidebar-accent",
              !sidebarOpen && "justify-center px-0",
            )}
          >
            <span className="relative">
              <MessageSquare className={cn("h-5 w-5 shrink-0", piscar && "animate-bounce text-primary")} />
              {totalNaoLidas > 0 && (
                <span className="absolute -top-2 -right-2 flex h-4 min-w-4 items-center justify-center">
                  {piscar && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive opacity-75" />}
                  <span className="relative rounded-full bg-destructive px-1 text-[10px] font-bold leading-4 text-destructive-foreground">{formatarBadgeChat(totalNaoLidas, 9)}</span>
                </span>
              )}
            </span>
            {sidebarOpen && <span className="truncate">Chat da equipe</span>}
          </button>
        </TooltipTrigger>
        {!sidebarOpen && <TooltipContent side="right">Chat da equipe</TooltipContent>}
      </Tooltip>

      {ativa.c && createPortal(<ChamadaFlutuante chamada={ativa.c} nome={ativa.c.nome} titulo={ativa.c.titulo} onEncerrar={() => void encerrarChamadaAtiva()}
        meet min={ativa.min} onMin={(v) => setEstadoChamada({ min: v })} chatAberto={ativa.chat && open}
        onChat={() => { if (!open) { setOpen(true); setEstadoChamada({ chat: true }); } else setEstadoChamada({ chat: !ativa.chat }); }} />, document.body)}
      {open && createPortal(
        <div
          ref={painelRef}
          style={redimensionavel && desktop ? { width: largura } : undefined}
          className={cn(
            modoMeet === "chat"
              ? "fixed inset-y-0 right-0 z-[60] flex w-full flex-col overflow-hidden border-l border-border bg-popover text-popover-foreground shadow-2xl md:w-[380px] max-md:top-[55%]"
              : modoMeet === "oculto"
                ? "hidden"
                : acoplado
              ? cn("flex h-full w-[400px] flex-col overflow-hidden bg-popover text-popover-foreground animate-in fade-in", lado === "direita" ? "border-l border-border slide-in-from-right-4" : "border-r border-border slide-in-from-left-4")
              : cn(
                  "fixed bottom-4 z-50 flex flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl transition-all duration-300 animate-in fade-in slide-in-from-bottom-4",
                  "max-md:inset-x-2 max-md:bottom-2 max-md:top-20 max-md:h-auto max-md:w-auto max-md:max-w-none",
                  sidebarOpen ? "md:left-[15.5rem]" : "md:left-[4.5rem]",
                  "md:h-[560px] md:w-[380px] md:max-h-[calc(100vh-2rem)] md:max-w-[calc(100vw-5.5rem)]",
                ),
            acoplado && "relative",
          )}
        >
          {redimensionavel && desktop && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Arraste para ajustar a largura do chat"
              title="Arraste para ajustar a largura"
              onPointerDown={(e) => iniciarArraste(e, bordaEsquerda)}
              onDoubleClick={() => { setLargura(400); localStorage.setItem("chat-interno-largura", "400"); }}
              className={cn("absolute inset-y-0 z-10 w-1.5 cursor-col-resize transition-colors hover:bg-primary/40", bordaEsquerda ? "left-0" : "right-0")}
            />
          )}
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div>
              <p className="text-sm font-semibold">Chat da equipe</p>
              <p className="flex items-center gap-1.5 text-xs text-success">
                <span className="h-2 w-2 rounded-full bg-success" /> Online
              </p>
            </div>
            <div className="flex gap-1">
              {acoplado && (
                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setLado((l) => (l === "direita" ? "esquerda" : "direita"))} aria-label="Trocar de lado" title={lado === "direita" ? "Mover para a esquerda" : "Mover para a direita"}>
                  <ArrowLeftRight className="h-4 w-4" />
                </Button>
              )}
              <Button variant="ghost" size="icon" className="h-8 w-8 max-md:hidden" onClick={() => setExpanded((e) => !e)} aria-label={expanded ? "Voltar a flutuar" : "Fixar na lateral"} title={expanded ? "Voltar a flutuar" : "Fixar na lateral"}>
                {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </Button>
              <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setOpen(false)} aria-label="Fechar">
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {sel ? (
            <div className="flex min-h-0 flex-1">
              <ScrollArea className="w-14 shrink-0 border-r border-border max-sm:hidden">
                <div className="flex flex-col items-center gap-1 py-2">
                  {lista.map((u) => {
                    const id = String(u["id"]);
                    const nomeU = String(pick(u, ["nome"], "Usuário"));
                    const ativo = sel.tipo === "direto" && String(sel.outro["id"]) === id;
                    const n = naoLidas[id] ?? 0;
                    return (
                      <Tooltip key={id}>
                        <TooltipTrigger asChild>
                          <button type="button" onClick={() => { setSel({ tipo: "direto", outro: u }); setNaoLidas((x) => ({ ...x, [id]: 0 })); }} aria-label={nomeU} className={cn("relative rounded-full p-0.5 transition", ativo ? "ring-2 ring-primary" : "hover:ring-2 hover:ring-accent")}>
                            <Avatar className="h-9 w-9">
                              <AvatarImage src={String(pick(u, ["foto"], ""))} alt={nomeU} />
                              <AvatarFallback className="text-xs">{iniciais(nomeU)}</AvatarFallback>
                            </Avatar>
                            <span className={cn("absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full border-2 border-popover", online.has(id) ? "bg-success" : "bg-muted-foreground")} />
                            {n > 0 && <span className="absolute -top-1 -right-1 rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground">{n}</span>}
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="right">{nomeU}</TooltipContent>
                      </Tooltip>
                    );
                  })}
                </div>
              </ScrollArea>
              <Conversa
                key={sel.tipo === "direto" ? `d${sel.outro["id"]}` : `g${sel.canal["id"]}`}
                me={me}
                empresaId={empresaId}
                semTarefas={condo}
                sel={sel}
                usuarios={usuarios}
                isOnline={sel.tipo === "direto" && online.has(String(sel.outro["id"]))}
                onBack={() => setSel(null)}
                onModoMeet={setModoMeet}
              />
            </div>
          ) : (
            <Tabs value={aba} onValueChange={(v) => setAba(v as AbaChatInterno)} className="flex min-h-0 flex-1 flex-col animate-in fade-in">
              <TabsList className={cn("mx-3 mt-3 grid overflow-visible sm:mx-4", condo ? "grid-cols-2" : "grid-cols-3")}>
                <TabsTrigger
                  value="atendentes"
                  aria-label={contagens.atendentes > 0 ? `${condo ? "Pessoas" : "Atendentes"}, ${contagens.atendentes} não lida${contagens.atendentes > 1 ? "s" : ""}` : (condo ? "Pessoas" : "Atendentes")}
                  className="relative overflow-visible px-1.5 max-sm:text-xs data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
                >
                  <span className="truncate">{condo ? "Pessoas" : "Atendentes"}</span>
                  {contagens.atendentes > 0 && (
                    <span className="pointer-events-none absolute -top-2 -right-1 z-10 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-none text-destructive-foreground shadow-sm">
                      {formatarBadgeChat(contagens.atendentes)}
                    </span>
                  )}
                </TabsTrigger>
                <TabsTrigger
                  value="grupos"
                  aria-label={contagens.grupos > 0 ? `Grupos, ${contagens.grupos} não lida${contagens.grupos > 1 ? "s" : ""}` : "Grupos"}
                  className="relative overflow-visible px-1.5 max-sm:text-xs data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
                >
                  <span className="truncate">Grupos</span>
                  {contagens.grupos > 0 && (
                    <span className="pointer-events-none absolute -top-2 -right-1 z-10 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-none text-destructive-foreground shadow-sm">
                      {formatarBadgeChat(contagens.grupos)}
                    </span>
                  )}
                </TabsTrigger>
                {!condo && (
                  <TabsTrigger
                    value="tarefas"
                    aria-label={contagens.tarefas > 0 ? `Tarefas, ${contagens.tarefas} pendente${contagens.tarefas > 1 ? "s" : ""}` : "Tarefas"}
                    className="relative overflow-visible px-1.5 max-sm:text-xs data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
                  >
                    <span className="truncate">Tarefas</span>
                    {contagens.tarefas > 0 && (
                      <span className="pointer-events-none absolute -top-2 -right-1 z-10 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-none text-destructive-foreground shadow-sm">
                        {formatarBadgeChat(contagens.tarefas)}
                      </span>
                    )}
                  </TabsTrigger>
                )}
              </TabsList>
              <TabsContent value="atendentes" className="flex min-h-0 flex-1 flex-col">
                <div className="relative mx-4 my-3">
                  <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder={condo ? "Pesquise moradores e equipe..." : "Pesquise entre os atendentes..."} className="pl-9" />
                </div>
                <ScrollArea className="min-h-0 flex-1">
                  <div className="space-y-0.5 px-2 pb-3">
                    {lista.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">Nenhum atendente encontrado.</p>}
                    {lista.map((u) => {
                      const nome = String(pick(u, ["nome"], "Usuário"));
                      const on = online.has(String(u["id"]));
                      return (
                        <button key={String(u["id"])} type="button" onClick={() => setSel({ tipo: "direto", outro: u })} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-accent">
                          <div className="relative">
                            <Avatar className="h-10 w-10">
                              <AvatarImage src={String(pick(u, ["foto"], ""))} alt={nome} />
                              <AvatarFallback>{iniciais(nome)}</AvatarFallback>
                            </Avatar>
                            <span className={cn("absolute right-0 bottom-0 h-3 w-3 rounded-full border-2 border-popover", on ? "bg-success" : "bg-muted-foreground")} />
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{nome}</p>
                            <p className={cn("text-xs", on ? "text-success" : "text-muted-foreground")}>{on ? "Online" : "Offline"}</p>
                          </div>
                          {(naoLidas[String(u["id"])] ?? 0) > 0 && <span className="ml-auto rounded-full bg-destructive px-1.5 text-xs font-bold text-destructive-foreground">{naoLidas[String(u["id"])]}</span>}
                        </button>
                      );
                    })}
                  </div>
                </ScrollArea>
              </TabsContent>
              <TabsContent value="grupos" className="flex min-h-0 flex-1 flex-col">
                {criando ? (
                  <div className="flex min-h-0 flex-1 flex-col gap-2 p-4">
                    <Input value={gNome} onChange={(e) => setGNome(e.target.value)} placeholder="Nome do grupo" />
                    <p className="text-xs text-muted-foreground">Participantes</p>
                    <ScrollArea className="min-h-0 flex-1 rounded-md border border-border">
                      <div className="p-1">
                        {usuarios.map((u) => {
                          const id = String(u["id"]);
                          const on = gMembros.has(id);
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => setGMembros((s) => { const n = new Set(s); if (on) n.delete(id); else n.add(id); return n; })}
                              className={cn("flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-sm hover:bg-accent", on && "bg-accent")}
                            >
                              {String(pick(u, ["nome"], "Usuário"))}
                              {on && <Check className="h-4 w-4 text-primary" />}
                            </button>
                          );
                        })}
                      </div>
                    </ScrollArea>
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" size="sm" onClick={() => setCriando(false)}>Cancelar</Button>
                      <Button size="sm" onClick={() => void criarGrupo()}>Salvar</Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="px-4 py-3">
                      <Button size="sm" variant="outline" className="w-full" onClick={() => setCriando(true)}>
                        <Plus className="mr-1 h-4 w-4" /> Novo grupo
                      </Button>
                    </div>
                    <ScrollArea className="min-h-0 flex-1">
                      <div className="space-y-0.5 px-2 pb-3">
                        {gruposOrdenados.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">Nenhum grupo criado ainda.</p>}
                        {gruposOrdenados.map((g) => (
                          <button key={String(g["id"])} type="button" onClick={() => setSel({ tipo: "grupo", canal: g })} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-accent">
                            <Avatar className="h-10 w-10"><AvatarFallback><Users className="h-4 w-4" /></AvatarFallback></Avatar>
                            <p className="truncate text-sm font-medium">{String(g["nome"] ?? "Grupo")}</p>
                            {(naoLidas[String(g["id"])] ?? 0) > 0 && <span className="ml-auto rounded-full bg-destructive px-1.5 text-xs font-bold text-destructive-foreground">{naoLidas[String(g["id"])]}</span>}
                          </button>
                        ))}
                      </div>
                    </ScrollArea>
                  </>
                )}
              </TabsContent>
              {!condo && <TabsContent value="tarefas" className="flex min-h-0 flex-1 flex-col">
                <TarefasChat me={me} empresaId={empresaId} usuarios={usuarios} onAvisar={avisar} />
              </TabsContent>}
            </Tabs>
          )}
        </div>,
        acoplado && dockEl ? dockEl : document.body,
      )}
    </>
  );
}

type Anexo = { url: string; nome: string; tipo: string };

function Conversa({ me, empresaId, sel, usuarios, isOnline, onBack, onModoMeet, semTarefas }: { semTarefas?: boolean; me: string; empresaId: string; sel: Sel; usuarios: Row[]; isOnline: boolean; onBack: () => void; onModoMeet?: (modo: "off" | "chat" | "oculto") => void }) {
  const qc = useQueryClient();
  const nome = sel.tipo === "direto" ? String(pick(sel.outro, ["nome"], "Usuário")) : String(sel.canal["nome"] ?? "Grupo");
  const [canalId, setCanalId] = useState<string>(sel.tipo === "grupo" ? String(sel.canal["id"]) : "");
  const [texto, setTexto] = useState("");
  const [respondendo, setRespondendo] = useState<Citacao | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [imagemAberta, setImagemAberta] = useState<Anexo | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const { usuario } = useAuth();
  const meuNome = String(pick(usuario, ["nome"], "Colaborador"));
  const chamada = useChamadaAtiva().c;
  const [gerenciar, setGerenciar] = useState(false);
  void onModoMeet;
  const endRef = useRef<HTMLDivElement>(null);
  const key = ["chat-interno", canalId];
  const nomes = useMemo(() => new Map(usuarios.map((u) => [String(u["id"]), String(pick(u, ["nome"], "Usuário"))])), [usuarios]);

  useEffect(() => {
    if (sel.tipo !== "direto") return;
    canalDireto(me, String(sel.outro["id"]), empresaId).then(setCanalId).catch((e: Error) => toast.error(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { data: msgs = [] } = useQuery({
    queryKey: key,
    enabled: !!canalId,
    queryFn: async () => {
      // Procedure rápida (índice canal_id+criado_em); consulta direta se ainda não existir.
      const rpc = await supabase.rpc("fn_chat_interno_mensagens" as never, { p_canal_id: canalId, p_limite: 300 } as never);
      if (!rpc.error && Array.isArray(rpc.data)) return rpc.data as Row[];
      const { data, error } = await tabelaLeitura(TABLE).eq("canal_id", canalId).order("criado_em", { ascending: true }).limit(300);
      if (error) throw error;
      return (data ?? []) as Row[];
    },
  });

  useEffect(() => {
    canalAberto = canalId;
    return () => {
      if (canalAberto === canalId) canalAberto = "";
    };
  }, [canalId]);

  useEffect(() => {
    if (!canalId) return;
    const ch = supabase
      .channel(`chat_interno:${canalId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: TABLE, filter: `canal_id=eq.${canalId}` }, () => {
        void qc.invalidateQueries({ queryKey: key });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canalId]);

  // Marca como lidas as mensagens recebidas (função atômica no banco; fallback por linha).
  useEffect(() => {
    const pendentes = msgs.filter((m) => String(m["remetente_id"]) !== me && !leitoresDe(m).includes(me));
    if (pendentes.length && canalId) {
      void (async () => {
        const { error } = await supabase.rpc("chat_interno_marcar_canal_lido" as never, { p_canal_id: canalId, p_usuario_id: me } as never);
        if (error) {
          for (const m of pendentes) {
            await supabase.from(TABLE).update({ lida_por: [...leitoresDe(m), me] } as never).eq("id", String(m["id"]));
          }
        }
      })();
    }
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs, me, canalId]);

  // Arquivos colados ou escolhidos ficam pendentes junto do texto até o atendente enviar.
  const [anexosPend, setAnexosPend] = useState<{ file: File; url: string }[]>([]);
  const anexosPendRef = useRef(anexosPend);
  anexosPendRef.current = anexosPend;
  useEffect(() => () => anexosPendRef.current.forEach((p) => URL.revokeObjectURL(p.url)), []);
  useEffect(() => { setAnexosPend((l) => { l.forEach((p) => URL.revokeObjectURL(p.url)); return []; }); }, [canalId]);
  const removerPendente = (i: number) => setAnexosPend((l) => { const p = l[i]; if (p) URL.revokeObjectURL(p.url); return l.filter((_, j) => j !== i); });

  const subir = async (original: File): Promise<Anexo | null> => {
    const file = original.type.startsWith("image/") ? await comprimirImagem(original, "chat") : original;
    const path = `interno/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]/g, "_")}`;
    const up = await supabase.storage.from("chat_media").upload(path, file, file.type ? { contentType: file.type } : undefined);
    if (up.error) { toast.error(up.error.message); return null; }
    const url = supabase.storage.from("chat_media").getPublicUrl(path).data.publicUrl;
    const t = file.type;
    return { url, nome: file.name, tipo: t.startsWith("image/") ? "imagem" : t.startsWith("audio/") ? "audio" : t.startsWith("video/") ? "video" : "documento" };
  };

  const enviar = async (anexo?: Anexo) => {
    const msg = anexo ? "" : texto.trim();
    const pend = anexo ? [] : anexosPend;
    if ((!msg && !anexo && !pend.length) || !canalId) return;
    setEnviando(true);
    const lista: Anexo[] = anexo ? [anexo] : [];
    for (const p of pend) {
      const a = await subir(p.file);
      if (!a) { setEnviando(false); return; }
      lista.push(a);
    }
    const linha: Record<string, unknown> = {
      empresa_id: empresaId,
      canal_id: canalId,
      remetente_id: me,
      mensagem: msg || lista[0]?.nome || "",
      anexos: lista,
      lida_por: [me],
    };
    if (respondendo) linha["citacao"] = respondendo;
    let { error } = await supabase.from(TABLE).insert(linha as never);
    // Banco ainda sem a coluna "citacao": envia sem a citação.
    if (error && respondendo && /citacao/i.test(error.message)) {
      delete linha["citacao"];
      ({ error } = await supabase.from(TABLE).insert(linha as never));
    }
    setEnviando(false);
    if (error) { toast.error(error.message); return; }
    if (!anexo) { setTexto(""); setRespondendo(null); }
    if (pend.length) { pend.forEach((p) => URL.revokeObjectURL(p.url)); setAnexosPend([]); }
    void qc.invalidateQueries({ queryKey: key });
  };

  /** Clipe e colar: o arquivo fica pendente junto do texto, sem enviar. */
  const anexar = (original: File) => {
    setAnexosPend((l) => [...l, { file: original, url: URL.createObjectURL(original) }]);
    if (fileRef.current) fileRef.current.value = "";
  };
  /** Áudio gravado: sobe e envia na hora, sem mexer no texto digitado. */
  const enviarArquivo = async (f: File) => {
    setEnviando(true);
    const a = await subir(f);
    setEnviando(false);
    if (a) await enviar(a);
  };

  const colar = (e: import("react").ClipboardEvent<HTMLTextAreaElement>) => {
    const item = Array.from(e.clipboardData.items).find((i) => i.type.startsWith("image/"));
    const f = item?.getAsFile();
    if (!f) return;
    e.preventDefault();
    const ext = f.type.split("/")[1] || "png";
    anexar(new File([f], `print-${Date.now()}.${ext}`, { type: f.type }));
  };

  const [gravando, setGravando] = useState(false);
  const [segundos, setSegundos] = useState(0);
  const recRef = useRef<MediaRecorder | null>(null);
  useEffect(() => {
    if (!gravando) return;
    const t = setInterval(() => setSegundos((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [gravando]);

  const gravar = async () => {
    if (gravando) { recRef.current?.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const partes: Blob[] = [];
      rec.ondataavailable = (ev) => ev.data.size && partes.push(ev.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        setGravando(false);
        const tipo = rec.mimeType || "audio/webm";
        const blob = new Blob(partes, { type: tipo });
        if (blob.size > 0 && !(rec as MediaRecorder & { cancelado?: boolean }).cancelado) {
          void enviarArquivo(new File([blob], `audio-${Date.now()}.${tipo.includes("ogg") ? "ogg" : tipo.includes("mp4") ? "m4a" : "webm"}`, { type: tipo }));
        }
      };
      recRef.current = rec;
      setSegundos(0);
      setGravando(true);
      rec.start();
    } catch {
      toast.error("Não foi possível acessar o microfone. Verifique a permissão do navegador.");
    }
  };
  const cancelarGravacao = () => {
    const r = recRef.current as (MediaRecorder & { cancelado?: boolean }) | null;
    if (r) { r.cancelado = true; r.stop(); }
  };

  const apagar = async (m: Row, anexos: Anexo[]) => {
    const ok = await confirmar({ title: "Apagar mensagem?", description: anexos.length ? "A mensagem e o arquivo serão apagados para todos na conversa." : "A mensagem será apagada para todos na conversa.", destructive: true });
    if (!ok) return;
    const { data, error } = await supabase.from(TABLE).delete().eq("id", String(m["id"])).eq("remetente_id", me).select("id");
    if (error || !data?.length) { toast.error(error?.message ?? "Não foi possível apagar. Rode o script atendeai-chat-apagar-mensagens.sql no banco."); return; }
    const marca = "/object/public/chat_media/";
    const caminhos = anexos.map((a) => { const i = a.url.indexOf(marca); return i >= 0 ? decodeURIComponent(a.url.slice(i + marca.length).split("?")[0]!) : ""; }).filter(Boolean);
    if (caminhos.length) await supabase.storage.from("chat_media").remove(caminhos);
    toast.success("Mensagem apagada.");
    void qc.invalidateQueries({ queryKey: key });
  };

  const [novaTarefa, setNovaTarefa] = useState(false);

  const iniciarChamada = async (video: boolean) => {
    if (!canalId || chamada) return;
    const sala = novaSala();
    setEstadoChamada({ c: { sala, video, inicio: Date.now(), iniciador: meuNome, canalId, empresaId, me, nome: meuNome, titulo: `Chamada · ${nome}` }, min: false, chat: true });
    await supabase.from(TABLE).insert({
      empresa_id: empresaId, canal_id: canalId, remetente_id: me,
      mensagem: `${CONVITE}${sala}|${video ? 1 : 0}`, anexos: [], lida_por: [me],
    });
    void qc.invalidateQueries({ queryKey: key });
  };

  const entrar = (sala: string, video: boolean) => {
    if (chamada) return;
    setEstadoChamada({ c: { sala, video, inicio: Date.now(), canalId, empresaId, me, nome: meuNome, titulo: `Chamada · ${nome}` }, min: false, chat: true });
  };

  const encerrar = async () => { await encerrarChamadaAtiva(); void qc.invalidateQueries({ queryKey: key }); };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden animate-in fade-in slide-in-from-right-4">
      <div className="flex items-center gap-2 border-b border-border px-2 py-2">
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onBack} aria-label="Voltar">
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <Avatar className="h-8 w-8">
          {sel.tipo === "direto" && <AvatarImage src={String(pick(sel.outro, ["foto"], ""))} alt={nome} />}
          <AvatarFallback>{sel.tipo === "grupo" ? <Users className="h-4 w-4" /> : iniciais(nome)}</AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          {sel.tipo === "grupo" ? (
            <button type="button" onClick={() => setGerenciar(true)} className="block max-w-full truncate rounded text-left text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" title="Ver e gerenciar participantes">{nome}</button>
          ) : <p className="truncate text-sm font-medium">{nome}</p>}
          {sel.tipo === "direto" ? (
            <p className={cn("text-xs", isOnline ? "text-success" : "text-muted-foreground")}>{isOnline ? "Online" : "Offline"}</p>
          ) : (
            <p className="text-xs text-muted-foreground">Grupo</p>
          )}
        </div>
        {sel.tipo === "grupo" && <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setGerenciar(true)} aria-label="Participantes do grupo" title="Participantes do grupo">
          <Users className="h-4 w-4" />
        </Button>}
        {!semTarefas && <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setNovaTarefa(true)} aria-label="Nova tarefa" title={sel.tipo === "direto" ? `Nova tarefa para ${nome}` : "Nova tarefa"}>
          <ClipboardList className="h-4 w-4" />
        </Button>}
        <Button variant="ghost" size="icon" className="h-8 w-8" disabled={!canalId || !!chamada} onClick={() => void iniciarChamada(false)} aria-label="Chamada de áudio">
          <Phone className="h-4 w-4" />
        </Button>
        <Button variant="ghost" size="icon" className="h-8 w-8" disabled={!canalId || !!chamada} onClick={() => void iniciarChamada(true)} aria-label="Chamada de vídeo">
          <Video className="h-4 w-4" />
        </Button>
      </div>
      {sel.tipo === "grupo" && <GerenciarGrupo open={gerenciar} onOpenChange={setGerenciar} canal={sel.canal} me={me} meuNome={meuNome} usuarios={usuarios} onSaiu={onBack} />}
      <Dialog open={novaTarefa} onOpenChange={setNovaTarefa}>
        <DialogContent className="flex max-h-[90vh] flex-col p-0">
          <DialogHeader className="px-4 pt-4"><DialogTitle>{sel.tipo === "direto" ? `Nova tarefa para ${nome}` : "Nova tarefa"}</DialogTitle></DialogHeader>
          {novaTarefa && (
            <NovaTarefa me={me} empresaId={empresaId} usuarios={usuarios} responsavelInicial={sel.tipo === "direto" ? String(sel.outro["id"]) : me}
              onCancel={() => setNovaTarefa(false)}
              onSaved={async (resp, titulo) => {
                setNovaTarefa(false);
                void qc.invalidateQueries({ queryKey: ["tarefas-usuarios", me] });
                if (resp !== me && canalId && sel.tipo === "direto" && resp === String(sel.outro["id"])) {
                  await supabase.from(TABLE).insert({ empresa_id: empresaId, canal_id: canalId, remetente_id: me, mensagem: `📋 Nova tarefa para você: "${titulo}". Abra a aba Tarefas para aceitar ou recusar.`, anexos: [], lida_por: [me] });
                  void qc.invalidateQueries({ queryKey: key });
                }
              }} />
          )}
        </DialogContent>
      </Dialog>


      <ScrollArea className="min-h-0 min-w-0 flex-1 [&_[data-radix-scroll-area-viewport]>div]:!block [&_[data-radix-scroll-area-viewport]>div]:!min-w-0">
        <div className="min-w-0 space-y-2 p-3">
          {!canalId && <Loader2 className="mx-auto my-8 h-5 w-5 animate-spin text-muted-foreground" />}
          {canalId && msgs.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">Envie a primeira mensagem para {nome}.</p>}
          {msgs.map((m) => {
            const mine = String(m["remetente_id"]) === me;
            const txt = String(m["mensagem"] ?? "");
            const autor = mine ? "Você" : (nomes.get(String(m["remetente_id"])) ?? "Usuário");
            if (txt.startsWith(CONVITE) || txt.startsWith(ENCERRADA)) {
              const convite = txt.startsWith(CONVITE);
              const [, sala = "", v = "1"] = txt.split("|");
              const video = v === "1";
              return (
                <div key={String(m["id"])} className="flex justify-center">
                  <div className="w-full max-w-[85%] rounded-xl border border-border bg-card p-3 text-sm">
                    <div className="flex items-center gap-2 font-medium">
                      {convite && video ? <Video className="h-4 w-4 text-primary" /> : <Phone className="h-4 w-4 text-primary" />}
                      {convite ? `${autor} iniciou uma chamada de ${video ? "vídeo" : "áudio"}` : ENCERRADA.replace("📞 ", "")}
                      <span className="ml-auto text-[10px] text-muted-foreground">{hora(m["criado_em"])}</span>
                    </div>
                    {!convite && <p className="mt-1 text-xs text-muted-foreground">{txt.split("\n").slice(1).join(" ")}</p>}
                    {convite && (
                      <Button size="sm" className="mt-2 w-full" disabled={!!chamada} onClick={() => entrar(sala, video)}>
                        {chamada?.sala === sala ? "Você está nesta chamada" : mine ? "Voltar à chamada" : "Entrar na chamada"}
                      </Button>
                    )}
                  </div>
                </div>
              );
            }
            const anexos = (Array.isArray(m["anexos"]) ? m["anexos"] : []) as Anexo[];
            return (
              <div key={String(m["id"])} id={`msg-${String(m["id"])}`} className={cn("group flex min-w-0 items-center gap-1 transition", mine ? "flex-row-reverse" : "flex-row")}>
                <div className={cn("min-w-0 max-w-[80%] overflow-hidden rounded-2xl px-3 py-2 text-sm [overflow-wrap:anywhere]", mine ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm bg-muted")}>
                  {!mine && sel.tipo === "grupo" && <p className="mb-0.5 text-xs font-semibold text-primary">{nomes.get(String(m["remetente_id"])) ?? "Usuário"}</p>}
                  {(() => { const c = lerCitacao(m["citacao"]); return c ? <CitacaoNoBalao citacao={c} claro={mine} /> : null; })()}
                  {anexos.map((a, i) =>
                    a.tipo === "imagem" ? (
                      <button key={i} type="button" onClick={() => abrirArquivo({ url: a.url, titulo: a.nome || "Imagem", nome: a.nome, tipo: "image/*" })} className="block cursor-zoom-in" aria-label="Ampliar imagem">
                        <img src={a.url} alt={a.nome || "Imagem"} className="mb-1 max-h-48 rounded-lg" />
                      </button>
                    ) : a.tipo === "audio" ? (
                      <audio key={i} src={a.url} controls preload="metadata" className="mb-1 h-10 w-56 max-w-full" />
                    ) : a.tipo === "video" ? (
                      <video key={i} src={a.url} controls preload="metadata" className="mb-1 max-h-60 max-w-full rounded-lg" />
                    ) : (
                      <button key={i} type="button" onClick={() => abrirArquivo({ url: a.url, titulo: a.nome || "Arquivo", nome: a.nome })} className="flex items-center gap-2 text-left underline">
                        <FileText className="h-4 w-4" /> {a.nome || "Arquivo"}
                      </button>
                    ),
                  )}
                  {(anexos.length === 0 || (txt.trim() !== "" && !anexos.some((a) => a.nome === txt))) && <p className="break-words whitespace-pre-wrap"><Linkify text={String(m["mensagem"] ?? "")} /></p>}
                  {(() => {
                    const leitores = leitoresDe(m).filter((u) => u !== me);
                    const vista = leitores.length > 0;
                    const quem = leitores.map((u) => nomes.get(u) ?? "Usuário").join(", ");
                    return (
                      <p className={cn("mt-0.5 flex items-center justify-end gap-1 text-[10px]", mine ? "text-primary-foreground/70" : "text-muted-foreground")}>
                        {hora(m["criado_em"])}
                        {mine && (
                          <span title={vista ? `Visualizada${sel.tipo === "grupo" ? ` por ${quem}` : ""}` : "Enviada, ainda não visualizada"} aria-label={vista ? "Visualizada" : "Enviada"} className={cn("inline-flex", vista && "text-primary-foreground")}>
                            {vista ? <CheckCheck className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
                          </span>
                        )}
                      </p>
                    );
                  })()}
                </div>
                <Button
                  type="button" variant="ghost" size="icon" tooltip="Responder" aria-label="Responder"
                  className="h-7 w-7 shrink-0 opacity-60 transition sm:opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  onClick={() => setRespondendo({ id: String(m["id"]), autor, texto: txt || anexos[0]?.nome || "Anexo" })}
                >
                  <CornerUpLeft className="h-3.5 w-3.5" />
                </Button>
                {mine && (
                  <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-destructive opacity-0 transition group-hover:opacity-100 focus:opacity-100" title="Apagar mensagem" aria-label="Apagar mensagem" onClick={() => void apagar(m, anexos)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            );
          })}
          <div ref={endRef} />
        </div>
      </ScrollArea>

      {respondendo && <div className="min-w-0 border-t border-border px-2 pt-2"><FaixaResposta citacao={respondendo} onCancelar={() => setRespondendo(null)} /></div>}
      <form
        className={cn("min-w-0 p-2", respondendo ? "pt-0" : "border-t border-border")}
        onSubmit={(e) => {
          e.preventDefault();
          void enviar();
        }}
      >
        <input ref={fileRef} type="file" accept="image/*,video/*,audio/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip" hidden onChange={(e) => e.target.files?.[0] && anexar(e.target.files[0])} />
        {gravando ? (
          <div className="flex items-center gap-1">
            <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" onClick={cancelarGravacao} aria-label="Cancelar gravação">
              <X className="h-4 w-4" />
            </Button>
            <div className="flex flex-1 items-center gap-2 px-2 text-sm text-destructive">
              <span className="h-2 w-2 animate-pulse rounded-full bg-destructive" /> Gravando {Math.floor(segundos / 60)}:{String(segundos % 60).padStart(2, "0")}
            </div>
            <Button type="button" size="icon" className="h-9 w-9 shrink-0" onClick={() => void gravar()} aria-label="Enviar áudio">
              <Send className="h-4 w-4" />
            </Button>
          </div>
        ) : (
          <div className="rounded-xl border border-input bg-background focus-within:ring-2 focus-within:ring-ring">
            {anexosPend.length > 0 && (
              <div className="flex flex-wrap gap-2 px-2 pt-2">
                {anexosPend.map((p, i) => (
                  <div key={p.url} className="relative">
                    {p.file.type.startsWith("image/") ? (
                      <img src={p.url} alt={p.file.name} className="h-16 w-16 rounded-md border border-border object-cover" />
                    ) : (
                      <div className="flex h-16 max-w-40 items-center gap-1 rounded-md border border-border px-2 text-xs"><FileText className="h-4 w-4 shrink-0" /><span className="truncate">{p.file.name}</span></div>
                    )}
                    <button type="button" onClick={() => removerPendente(i)} aria-label={`Remover ${p.file.name}`} title="Remover anexo" className="absolute -right-1.5 -top-1.5 rounded-full bg-foreground p-0.5 text-background">
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <textarea
              ref={(el) => { if (el) { el.style.height = "auto"; el.style.height = `${Math.min(Math.max(el.scrollHeight, 64), 220)}px`; } }}
              rows={3}
              value={texto}
              onChange={(e) => { setTexto(e.target.value); const el = e.currentTarget; el.style.height = "auto"; el.style.height = `${Math.min(Math.max(el.scrollHeight, 64), 220)}px`; }}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void enviar(); } }}
              onPaste={colar}
              placeholder="Mensagem (Shift+Enter pula linha)..."
              title="Enter envia · Shift+Enter pula linha"
              className="block max-h-56 min-h-16 w-full resize-none overflow-y-auto rounded-t-xl bg-transparent px-3 py-2 text-sm leading-5 placeholder:text-muted-foreground focus-visible:outline-none"
            />
            <div className="flex items-center gap-1 px-1 pb-1">
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={() => fileRef.current?.click()} aria-label="Anexar arquivo, imagem ou vídeo" title="Anexar arquivo, imagem ou vídeo" disabled={enviando || !canalId}>
                <Paperclip className="h-4 w-4" />
              </Button>
              <UploadInfo perfil="chat" arquivos />
              <div className="ml-auto" />
              {texto.trim() || anexosPend.length ? (
                <Button type="submit" size="icon" className="h-8 w-8 shrink-0" disabled={enviando || !canalId} aria-label="Enviar">
                  {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </Button>
              ) : (
                <Button type="button" size="icon" className="h-8 w-8 shrink-0" disabled={enviando || !canalId} onClick={() => void gravar()} aria-label="Gravar áudio" title="Gravar áudio">
                  {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />}
                </Button>
              )}
            </div>
          </div>
        )}
      </form>
      <Dialog open={!!imagemAberta} onOpenChange={(v) => !v && setImagemAberta(null)}>
        <DialogContent className="max-w-[min(92vw,1100px)] p-2">
          <DialogHeader className="sr-only"><DialogTitle>{imagemAberta?.nome || "Imagem"}</DialogTitle></DialogHeader>
          {imagemAberta && (
            <div className="flex flex-col items-center gap-2">
              <img src={imagemAberta.url} alt={imagemAberta.nome || "Imagem"} className="max-h-[80vh] w-auto rounded-md object-contain" />
              <a href={imagemAberta.url} download={imagemAberta.nome || true} className="text-xs text-primary underline">Baixar imagem</a>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
