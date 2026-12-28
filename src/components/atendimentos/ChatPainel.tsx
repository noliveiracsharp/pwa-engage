import { nomeParaCliente, nomeParaEquipe } from "@/lib/nome-atendimento";
import { projecaoColunas } from "@/lib/consulta-rpc";
import { comprimirImagem } from "@/lib/image-compress";
import { dispararPush } from "@/lib/push";
import { UploadInfo } from "@/components/ui/upload-info";
import { Linkify } from "@/components/ui/linkify";
import { usePagePermissions } from "@/hooks/usePagePermissions";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useChecklistGate } from "@/components/kanban/ChecklistGate";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  ArrowLeft, Ban, Bell, Bot, Clock, CornerUpLeft, Link2, Check, CheckCheck, EyeOff, FileText, Hand, Lock, MoreVertical, PanelRightClose, PanelRightOpen, ArrowRightLeft, MoveRight, Paperclip, Send, ShieldCheck, Smile, CheckCircle2, Loader2, Trash2, Users, Video, Phone, Wrench, ServerCog,
} from "lucide-react";
import { CitacaoNoBalao, FaixaResposta, lerCitacao, type Citacao } from "@/components/chat/Citacao";
import { ChamadaFlutuante, duracao, linkConvite, novaSala, type Chamada } from "./ChamadaFlutuante";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { supabase } from "@/integrations/supabase/client";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { rowId, text } from "@/lib/crud";
import { pick, type Row } from "@/lib/row";
import { filterPayload, useCols } from "@/lib/projetos";
import { useAudit } from "@/lib/audit";
import {
  A, M, dataDe, fotoPessoa, iniciais, isCliente, isIA, nomePessoa, tipoMidia,
  telefonePessoa, etapaHumano, etapaEncerrado, etapaPayload, isEncerrado, nomeEtapa,
} from "@/lib/atendimentos";
import { descreverSensiveis, detectarSensiveis, ofuscarTexto, type ItemSensivel } from "@/lib/ofuscar-dados";
import { tabelaLeitura } from "@/lib/procedures-lista";
import { avisoParticipacaoRecusada, planoMudancaDepartamento } from "@/lib/atendimentos-escopo";
import { aplicarReacao, apagarMensagemZapi, dispararMensagem, editarMensagemZapi, marcarEnvio, reagirMensagemZapi, type Reacao } from "@/lib/atendimentos-envio";
import { X, Pencil } from "lucide-react";
import { GravadorAudio } from "./GravadorAudio";
import { SinoBotao, SinoTarja, desarmarSino } from "./SinoAtendimento";
import { TranscricaoAudio } from "./TranscricaoAudio";
import { transcreverChamada } from "@/lib/chamada-transcricao.functions";
import { ProtocoloBadge } from "./ProtocoloBadge";
import { bloquearContato, SeloBloqueado, useBloqueados } from "./Bloqueios";
import { perguntar } from "@/components/layout/DialogoGlobal";
import { ManutencaoSheet, type OsInicial } from "@/components/manutencoes/ManutencaoSheet";
import { EnviarDiagnosticoDialog } from "@/components/agentes/EnviarDiagnosticoDialog";
import { empresaUsaAgentes } from "@/lib/agentes";
import { useAuth } from "@/hooks/useAuth";
import { AvaliacaoSelo, usePesquisaSatisfacao } from "./Pesquisa";
import { ChecklistEventoCard, dataChecklist, useChecklistsAtendimento } from "./ChecklistRespostas";
import { BibliotecaDocumentos } from "@/components/documentos/BibliotecaDocumentos";
import { urlAssinada } from "@/lib/arquivos-privados";
import { abrirArquivo } from "@/components/layout/VisualizadorArquivo";

const REACOES = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
/** Limite do arquivo (o WhatsApp aceita até 100 MB) e acima do qual vídeo vai como documento (o WhatsApp só toca vídeo até 16 MB). */
const LIMITE_ARQUIVO = 100 * 1024 * 1024;
const LIMITE_VIDEO_WHATS = 16 * 1024 * 1024;
const mb = (b: number) => `${(b / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;

const EMOJIS = "😀 😃 😄 😁 😅 😂 🙂 😉 😊 😍 😘 🤔 😐 😴 😢 😭 😡 👍 👎 👏 🙏 💪 👋 🤝 ✅ ❌ ⚠️ ❤️ 🔥 🎉 ⭐ 📦 📄 📞 💰 🕐 🚀 💬 📍 🙌".split(" ");

type Props = {
  atendimento: Row;
  pessoa: Row | undefined;
  instancia: Row | undefined;
  kanbans: Row[];
  etapas: Row[];
  notas: Row[];
  usuarios: Row[];
  onTransferir: () => void;
  painelAberto: boolean;
  onTogglePainel: () => void;
  onVoltar: () => void;
};

const RASCUNHOS = new Map<string, string>();
/** Mensagens apagadas nesta sessão: o refetch nunca as traz de volta. */
const APAGADAS = new Set<string>();
const EDITADAS = new Map<string, string>();

export function ChatPainel({ atendimento, pessoa, instancia, kanbans, etapas, notas, usuarios, onTransferir, painelAberto, onTogglePainel, onVoltar }: Props) {
  const qc = useQueryClient();
  const { usuarioId, empresaId } = useAudit();
  const usaAgentes = empresaUsaAgentes(useAuth().empresa);
  const bloqueioDe = useBloqueados(empresaId);
  const bloqueio = bloqueioDe(telefonePessoa(pessoa));
  const id = text(rowId(atendimento));
  const { data: colsMsg } = useCols("atendimentos_mensagem");
  const { data: colsAt } = useCols("atendimentos");
  const [texto, setTextoBruto] = useState(() => RASCUNHOS.get(id) ?? "");
  // Rascunho isolado por conversa: trocar de atendimento nunca leva o texto para outro cliente.
  const idRef = useRef(id);
  const setTexto = (v: string | ((t: string) => string)) =>
    setTextoBruto((atual) => {
      const novo = typeof v === "function" ? v(atual) : v;
      if (novo) RASCUNHOS.set(idRef.current, novo); else RASCUNHOS.delete(idRef.current);
      return novo;
    });
  useEffect(() => {
    if (idRef.current === id) return;
    idRef.current = id;
    setTextoBruto(RASCUNHOS.get(id) ?? "");
    setOfuscacao(null);
  }, [id]);
  const [respondendo, setRespondendo] = useState<Citacao | null>(null);
  const [interna, setInterna] = useState(false);
  // Dado sensível digitado: o aviso aparece, mas só o atendente decide ofuscar.
  const [ofuscacao, setOfuscacao] = useState<{ antes: string; depois: string; itens: ItemSensivel[] } | null>(null);
  const sensiveis = useMemo(() => (interna ? [] : detectarSensiveis(texto)), [texto, interna]);
  const ofuscarAgora = () => {
    const r = ofuscarTexto(texto);
    if (!r.itens.length) return;
    setOfuscacao({ antes: texto, depois: r.texto, itens: r.itens });
    setTexto(r.texto);
  };
  const desfazerOfuscacao = () => {
    if (!ofuscacao) return;
    setTexto(ofuscacao.antes);
    setOfuscacao(null);
  };
  const [enviando, setEnviando] = useState(false);
  const [pendentes, setPendentes] = useState<{ file: File; url: string }[]>([]);
  useEffect(() => () => pendentes.forEach((p) => URL.revokeObjectURL(p.url)), [pendentes]);
  useEffect(() => { setPendentes([]); }, [id]);
  const adicionarPendentes = (files: File[]) =>
    setPendentes((atual) => [...atual, ...files.map((file) => ({ file, url: URL.createObjectURL(file) }))].slice(0, 10));
  async function enviarTudo() {
    if (!pendentes.length) { await enviar(texto); return; }
    const lista = pendentes; const legenda = texto.trim();
    setPendentes([]);
    for (let i = 0; i < lista.length; i++) await anexar(lista[i]!.file, i === 0 ? legenda : "");
    setTexto("");
  }
  const [moverAberto, setMoverAberto] = useState(false);
  const [sinoAberto, setSinoAberto] = useState(false);
  const [documentosAberto, setDocumentosAberto] = useState(false);
  const [chamada, setChamada] = useState<Chamada | null>(null);
  const participantesRef = useRef<Set<string>>(new Set());
  const [fimChamada, setFimChamada] = useState<{ c: Chamada; fim: number; participantes: string[] } | null>(null);
  const [anotacoes, setAnotacoes] = useState("");
  const [transcrevendo, setTranscrevendo] = useState(false);
  async function transcreverGravacao(audio: Blob) {
    setTranscrevendo(true);
    try {
      const buf = new Uint8Array(await audio.arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      const r = await transcreverChamada({ data: { audio: btoa(bin), tipo: audio.type, participantes: [...participantesRef.current].join(", ") } });
      if (r.erro || !r.texto) toast.error(r.erro ?? "Não foi possível transcrever a chamada.");
      else setAnotacoes((a) => (a.trim() ? `${a.trim()}\n\n` : "") + r.texto);
    } catch {
      toast.error("Não foi possível transcrever a chamada.");
    } finally {
      setTranscrevendo(false);
    }
  }
  const pesquisa = usePesquisaSatisfacao();
  const perms = usePagePermissions("/atendimentos");
  const [excluirAberto, setExcluirAberto] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  const [osAberta, setOsAberta] = useState(false);
  const [osInicial, setOsInicial] = useState<OsInicial | null>(null);
  const [diagnosticoAberto, setDiagnosticoAberto] = useState(false);
  const checklist = useChecklistGate();
  const fimRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const autores = useMemo(
    () => new Map(usuarios.map((u) => [text(rowId(u)), text(pick(u, ["primeiro_nome", "nome", "nome_completo", "email"]))])),
    [usuarios],
  );
  // Nome que o cliente vê (Nome no atendimento do cadastro; em branco, o nome). Notas internas usam `autores`.
  const nomesCliente = useMemo(
    () => new Map(usuarios.map((u) => { const k = text(rowId(u)); return [k, nomeParaCliente(u, autores.get(k) ?? "")] as const; })),
    [usuarios, autores],
  );

  const nomesEquipe = useMemo(() => new Map(usuarios.map((u) => {
    const k = text(rowId(u));
    return [k, nomeParaEquipe(u, autores.get(k) ?? "")];
  })), [usuarios, autores]);

  // Outros chamados abertos do mesmo contato (cadastro duplicado, abertura manual ou mensagens simultâneas).
  const { data: duplicados = [] } = useQuery({
    queryKey: ["atendimentos-duplicados", id, text(pick(atendimento, A.kanban))],
    enabled: !!id,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_atendimentos_duplicados_contato" as never, { p_atendimento_id: id } as never);
      if (error) return [];
      return (Array.isArray(data) ? data : []) as { id: string; protocolo?: string; departamento?: string; modo?: string }[];
    },
  });
  const { data: mensagens = [], isLoading, isError: erroMensagens } = useQuery({
    queryKey: ["table", "atendimentos_mensagem", "at", id],
    // Realtime entrega na hora; o polling lento fica só como rede de segurança.
    refetchInterval: 20000,
    queryFn: async (): Promise<Row[]> => {
      // Procedure rápida (índice atendimento_id+created_at).
      const rpc = await supabase.rpc("fn_atendimentos_mensagens" as never, { p_atendimento_id: id, p_limite: 600 } as never);
      if (rpc.error) throw rpc.error;
      const linhas = (Array.isArray(rpc.data) ? rpc.data : []) as Row[];
      return linhas
        .filter((m) => m["apagada_para_todos"] !== true && !APAGADAS.has(text(rowId(m))))
        .map((m) => { const e = EDITADAS.get(text(rowId(m))); return e === undefined ? m : { ...m, mensagem: e, conteudo: e, texto: e }; })
        .sort(
        (a, b) => (dataDe(a, M.data)?.getTime() ?? 0) - (dataDe(b, M.data)?.getTime() ?? 0),
      );
    },
  });

  // Texto completo das mensagens que o atendente escolheu ofuscar: só a equipe vê.
  const { data: originais = [] } = useQuery({
    queryKey: ["table", "atendimentos_mensagem_original", "at", id],
    staleTime: 60_000,
    queryFn: async () => {
      const r = await tabelaLeitura("atendimentos_mensagem_original").eq("atendimento_id", id);
      if (r.error) { console.error(r.error); return [] as { mensagem_id: string; texto: string }[]; }
      return (r.data ?? []) as { mensagem_id: string; texto: string }[];
    },
  });
  const originalDe = useMemo(() => new Map(originais.map((o) => [String(o.mensagem_id), o.texto])), [originais]);

  // Mensagens novas chegam por WebSocket (Realtime), sem esperar o próximo ciclo.
  useEffect(() => {
    if (!id) return;
    const canal = supabase
      .channel(`at-msg-${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "atendimentos_mensagem", filter: `atendimento_id=eq.${id}` }, (payload) => {
        const nova = payload.new as Row | undefined;
        if (payload.eventType === "INSERT" && nova && nova["oculta_para_atendente"] !== true) {
          // Aplica direto no cache: aparece na hora, sem nova consulta.
          qc.setQueryData<Row[]>(["table", "atendimentos_mensagem", "at", id], (old) =>
            old && !old.some((m) => m["id"] === nova["id"]) ? [...old, nova] : old);
        } else if (payload.eventType === "UPDATE" && nova) {
          qc.setQueryData<Row[]>(["table", "atendimentos_mensagem", "at", id], (old) =>
            old?.map((m) => (m["id"] === nova["id"] ? { ...m, ...nova } : m)).filter((m) => m["apagada_para_todos"] !== true));
        } else {
          void qc.invalidateQueries({ queryKey: ["table", "atendimentos_mensagem", "at", id] });
        }
        void qc.invalidateQueries({ queryKey: ["table", "atendimentos_mensagem", "ultimas"] });
      })
      .subscribe();
    return () => { void supabase.removeChannel(canal); };
  }, [id, qc]);

  // Conversas anteriores do mesmo contato (outros protocolos): contexto para quem atende.
  const [verAnteriores, setVerAnteriores] = useState(false);
  useEffect(() => { setVerAnteriores(false); }, [id]);
  const { data: anteriores = [], isFetching: carregandoAnteriores } = useQuery({
    queryKey: ["table", "atendimentos_mensagem", "anteriores", id],
    enabled: verAnteriores && !!id,
    staleTime: 60_000,
    queryFn: async (): Promise<Row[]> => {
      const { data, error } = await supabase.rpc("fn_atendimentos_historico_contato" as never, { p_atendimento_id: id, p_limite: 300 } as never);
      if (error) {
        toast.error(/function|schema cache/i.test(error.message) ? "Rode o script de atendimentos (reações e histórico) para ver as conversas anteriores." : "Não foi possível carregar as conversas anteriores.");
        return [];
      }
      return (Array.isArray(data) ? data : []) as Row[];
    },
  });
  const blocosAnteriores = useMemo(() => {
    const grupos: { protocolo: string; fim: string; msgs: Row[] }[] = [];
    for (const m of anteriores) {
      const chave = text(m["atendimento_id"]);
      let g = grupos[grupos.length - 1];
      if (!g || text(g.msgs[0]?.["atendimento_id"]) !== chave) { g = { protocolo: text(m["_protocolo"]), fim: text(m["_encerrado_em"]), msgs: [] }; grupos.push(g); }
      g.msgs.push(m);
    }
    return grupos;
  }, [anteriores]);

  // Checklists de etapa entram na linha do tempo como eventos internos (nunca vão ao cliente).
  const { data: checklists = [] } = useChecklistsAtendimento(id);
  const linhaTempo = useMemo(() => {
    const itens: { tipo: "msg" | "ck"; t: number; row: Row }[] = [
      ...mensagens.map((m) => ({ tipo: "msg" as const, t: dataDe(m, M.data)?.getTime() ?? 0, row: m })),
      ...checklists.map((c) => ({ tipo: "ck" as const, t: dataChecklist(c).getTime(), row: c })),
    ];
    return itens.sort((a, b) => a.t - b.t);
  }, [mensagens, checklists]);

  useEffect(() => {
    fimRef.current?.scrollIntoView({ block: "end" });
  }, [linhaTempo.length, id]);

  // Presença em tempo real (digitando / gravando) via broadcast "chat_presence".
  const [presenca, setPresenca] = useState<"composing" | "recording" | null>(null);
  useEffect(() => {
    setPresenca(null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const canal = supabase
      .channel("chat_presence")
      .on("broadcast", { event: "*" }, (msg) => {
        const p = ((msg as { payload?: Row }).payload ?? {}) as Row;
        if (text(p["atendimento_id"]) !== text(id)) return;
        const st = text(p["status"]).toLowerCase();
        clearTimeout(timer);
        if (st === "composing" || st === "recording") {
          setPresenca(st);
          timer = setTimeout(() => setPresenca(null), 5000);
        } else setPresenca(null);
      })
      .subscribe();
    return () => { clearTimeout(timer); supabase.removeChannel(canal); };
  }, [id]);

  useEffect(() => {
    if (presenca) fimRef.current?.scrollIntoView({ block: "end" });
  }, [presenca]);

  // Só confirma leitura com mensagens carregadas e a página em foco.
  const leituraEmCurso = useRef(false);
  useEffect(() => {
    const marcar = async () => {
      const col = A.naoLidas.find((k) => k in atendimento);
      if (isLoading || erroMensagens || document.hidden || !document.hasFocus() || !col || Number(atendimento[col]) <= 0 || leituraEmCurso.current) return;
      leituraEmCurso.current = true;
      try {
        const { error } = await supabase.from("atendimentos").update({ [col]: 0 }).eq("id", id);
        if (error) { toast.error("Não foi possível confirmar a leitura das mensagens. Atualize a conversa."); return; }
        qc.setQueriesData<Row[]>({ queryKey: ["table", "atendimentos", "painel"] }, (rows) =>
          Array.isArray(rows) ? rows.map((r) => text(rowId(r)) === id ? { ...r, [col]: 0 } : r) : rows);
        void qc.invalidateQueries({ queryKey: ["table", "atendimentos", "selo"] });
        void qc.invalidateQueries({ queryKey: ["atendimento-autorizado"] });
      } finally { leituraEmCurso.current = false; }
    };
    void marcar();
    window.addEventListener("focus", marcar);
    document.addEventListener("visibilitychange", marcar);
    return () => { window.removeEventListener("focus", marcar); document.removeEventListener("visibilitychange", marcar); };
  }, [id, atendimento, isLoading, erroMensagens, mensagens, qc]);

  const nome = nomePessoa(pessoa);
  const kanban = kanbans.find((k) => text(rowId(k)) === text(pick(atendimento, A.kanban)));
  const status = nomeEtapa(atendimento, etapas);
  const encerrado = isEncerrado(atendimento, etapas);
  const ia = isIA(atendimento);
  const souResponsavel = usuarioId !== undefined && text(pick(atendimento, A.responsavel)) === text(usuarioId);

  const barra = texto.startsWith("/") ? texto.slice(1).toLowerCase() : null;
  const sugestoes = useMemo(
    () =>
      barra === null
        ? []
        : notas
            .filter((n) => `${text(n["atalho"])} ${text(n["descricao"])}`.toLowerCase().includes(barra))
            .slice(0, 8),
    [barra, notas],
  );

  async function atualizarAtendimento(values: Row, ok: string) {
    if (!colsAt?.length) { toast.error("Aguarde o carregamento dos campos do atendimento."); return false; }
    const { data, error } = await supabase.from("atendimentos").update(filterPayload(values, colsAt)).eq("id", id).select(projecaoColunas(colsAt)).returns<Row[]>().single();
    if (error || !data) {
      console.error(error);
      toast.error(error?.message ?? "Não foi possível confirmar a alteração do atendimento.");
      return false;
    }
    // Atualização imediata na lista (sem esperar recarregar do banco).
    qc.setQueriesData({ queryKey: ["table", "atendimentos"] }, (old: unknown) =>
      Array.isArray(old) ? old.map((r: Row) => (text(rowId(r)) === text(id) ? { ...r, ...(data as Row) } : r)) : old);
    qc.setQueriesData<Row | null>({ queryKey: ["atendimento-autorizado"] }, (old) =>
      old && text(rowId(old)) === text(id) ? { ...old, ...(data as Row) } : old);
    qc.invalidateQueries({ queryKey: ["table", "atendimentos"] });
    toast.success(ok);
    return true;
  }

  async function enviar(conteudo: string, extra: Row = {}) {
    if (!conteudo.trim() && !extra["midia_url"]) return;
    if (!colsMsg?.length) { toast.error("Aguarde o carregamento dos campos da mensagem antes de enviar."); return; }
    const projecao = projecaoColunas(colsMsg);
    setEnviando(true);
    const payload: Row = {
      atendimento_id: id,
      mensagem: conteudo,
      conteudo,
      texto: conteudo,
      tipo: "texto",
      msg_interna: interna,
      from_me: true,
      direcao: "saida",
      usuario_id: usuarioId,
      empresa_id: empresaId,
      ...(respondendo ? { citacao: respondendo } : {}),
      ...extra,
    };
    const citada = respondendo;
    // Notas internas nunca vão para a Z-API: não levam instância.
    if (!interna) payload["instancia_id"] = pick(atendimento, A.instancia);
    if (!interna) payload["status_envio"] = "pendente";
    // Envio otimista: limpa o campo e mostra o balão na hora, sem esperar banco nem Z-API.
    // Ofuscação aplicada nesta mensagem: o texto completo fica guardado para a equipe.
    const originalOfuscado = ofuscacao && conteudo === ofuscacao.depois ? ofuscacao.antes : null;
    const textoAnterior = texto;
    setTexto("");
    setRespondendo(null);
    setOfuscacao(null);
    const chaveMsgs = ["table", "atendimentos_mensagem", "at", id];
    const tmpId = `tmp-${Date.now()}`;
    qc.setQueryData<Row[]>(chaveMsgs, (old) => [...(old ?? []), { ...payload, id: tmpId, created_at: new Date().toISOString() }]);
    let persistida = false;
    try {
    const { data: salva, error } = await supabase.from("atendimentos_mensagem").insert(filterPayload(payload, colsMsg)).select(projecao).returns<Row[]>().single();
    if (error || !salva) {
      setEnviando(false);
      qc.setQueryData<Row[]>(chaveMsgs, (old) => (old ?? []).filter((m) => m["id"] !== tmpId));
      setTexto(textoAnterior);
      setRespondendo(citada);
      setOfuscacao(ofuscacao);
      console.error(error);
      toast.error(error?.message ?? "Não foi possível confirmar o registro da mensagem.");
      return;
    }
    persistida = true;
    qc.setQueryData<Row[]>(chaveMsgs, (old) => {
      const sem = (old ?? []).filter((m) => m["id"] !== tmpId && m["id"] !== (salva as Row)["id"]);
      return [...sem, salva as Row];
    });
    if (originalOfuscado) {
      const { error: eO } = await supabase.from("atendimentos_mensagem_original").insert({
        mensagem_id: rowId(salva), atendimento_id: id, empresa_id: empresaId, usuario_id: usuarioId, texto: originalOfuscado,
      } as never);
      // Banco sem a tabela ainda (script não rodado): a mensagem ofuscada segue normal.
      if (eO) console.error("Original ofuscado não guardado:", eO.message);
      else void qc.invalidateQueries({ queryKey: ["table", "atendimentos_mensagem_original", "at", id] });
    }
    setEnviando(false);
    if (!interna) void desarmarSino(id, atendimento, colsAt).then(() => qc.invalidateQueries({ queryKey: ["table", "atendimentos"] }));
    // Handoff silencioso: humano respondeu numa conversa da IA.
    // Chamado da fila sem responsável: quem responde assume (a avaliação vai para ele).
    if (!interna && !isIA(atendimento) && !pick(atendimento, A.responsavel) && usuarioId) {
      const { error: eR } = await supabase.from("atendimentos").update(filterPayload({ usuario_responsavel_id: usuarioId }, colsAt)).eq("id", id);
      if (!eR) qc.invalidateQueries({ queryKey: ["table", "atendimentos"] });
    }
    if (!interna && isIA(atendimento)) {
      const et = etapaHumano(etapas, text(pick(atendimento, A.kanban)));
      const { error: eH } = await supabase
        .from("atendimentos")
        .update(filterPayload({ modo: "Humano", modo_atendimento: "Humano", usuario_responsavel_id: usuarioId, ...(et ? etapaPayload(rowId(et), etapas) : {}) }, colsAt))
        .eq("id", id);
      if (eH) console.error(eH);
      else qc.invalidateQueries({ queryKey: ["table", "atendimentos"] });
    }
    if (!interna) {
      const mid = (salva as Row | null)?.["id"];
      // Disparo à Z-API em segundo plano: o atendente já pode digitar a próxima.
      void (async () => { try {
        await dispararMensagem({
          instancia,
          mensagemId: mid,
          atendimentoId: id,
          telefone: telefonePessoa(pessoa),
          texto: comAssinatura(conteudo),
          midiaUrl: extra["midia_url"] as string | undefined,
          tipo: extra["tipo"] as string | undefined,
          nomeArquivo: extra["nome_arquivo"] as string | undefined,
          responderA: citada?.externo ?? null,
        }).then((zid) => marcarEnvio(mid, "enviado", zid));
      } catch (e) {
        console.error(e);
        await marcarEnvio(mid, "falha");
        toast.error(`Mensagem salva, mas o envio falhou: ${(e as Error).message}`);
      }
      void qc.invalidateQueries({ queryKey: chaveMsgs });
      void qc.invalidateQueries({ queryKey: ["table", "atendimentos_mensagem", "ultimas"] });
      })();
    }
    } catch (e) {
      if (!persistida) {
        qc.setQueryData<Row[]>(chaveMsgs, (old) => (old ?? []).filter((m) => m["id"] !== tmpId));
        setTexto(textoAnterior); setRespondendo(citada); setOfuscacao(ofuscacao);
      }
      toast.error(persistida ? "Mensagem salva, mas uma atualização posterior falhou. Não reenvie a mensagem." : e instanceof Error ? e.message : "Não foi possível registrar a mensagem.");
    } finally { setEnviando(false); }
  }

  /** Nome do atendente em negrito no início da mensagem do WhatsApp. */
  function comAssinatura(c: string) {
    const quem = nomesCliente.get(text(usuarioId));
    return quem && c.trim() ? `*${quem}:*\n${c}` : c;
  }

  async function registrarInterna(conteudo: string) {
    const { error } = await supabase.from("atendimentos_mensagem").insert(
      filterPayload({ atendimento_id: id, mensagem: conteudo, conteudo, texto: conteudo, tipo: "texto", msg_interna: true, usuario_id: usuarioId, empresa_id: empresaId }, colsMsg),
    );
    if (error) console.error(error);
    qc.invalidateQueries({ queryKey: ["table", "atendimentos_mensagem"] });
  }

  async function iniciarChamada(video: boolean) {
    if (!colsMsg?.length) { toast.error("Aguarde o carregamento dos campos da mensagem."); return; }
    const sala = novaSala();
    const quem = nomesCliente.get(text(usuarioId)) || "O atendente";
    const link = linkConvite(sala, video);
    participantesRef.current = new Set();
    // A ata da chamada é interna: guarda o nome real de quem iniciou.
    setChamada({ sala, video, inicio: Date.now(), iniciador: autores.get(text(usuarioId)) || quem });
    const prev = interna;
    if (prev) setInterna(false);
    await enviarConvite(`${video ? "📹" : "📞"} ${quem} iniciou uma chamada ${video ? "de vídeo" : "de áudio"}. Toque no link para entrar:\n${link}`);
  }

  async function enviarConvite(conteudo: string, ok = "Convite da chamada enviado ao cliente", autorId?: unknown) {
    if (!colsMsg?.length) { toast.error("Aguarde o carregamento dos campos da mensagem."); return; }
    // Convite sempre vai para o cliente, mesmo se o modo nota interna estiver ligado.
    const payload: Row = {
      atendimento_id: id, mensagem: conteudo, conteudo, texto: conteudo, tipo: "texto", msg_interna: false,
      usuario_id: autorId ?? usuarioId, empresa_id: empresaId, instancia_id: pick(atendimento, A.instancia), status_envio: "pendente",
    };
    const { data: salva, error } = await supabase.from("atendimentos_mensagem").insert(filterPayload(payload, colsMsg)).select(projecaoColunas(colsMsg)).returns<Row[]>().single();
    if (error) { toast.error(error.message); return; }
    const mid = (salva as Row | null)?.["id"];
    try {
      const zid = await dispararMensagem({ instancia, mensagemId: mid, atendimentoId: id, telefone: telefonePessoa(pessoa), texto: conteudo });
      await marcarEnvio(mid, "enviado", zid);
      toast.success(ok);
    } catch (e) {
      await marcarEnvio(mid, "falha");
      toast.error(`Convite salvo, mas o envio falhou: ${(e as Error).message}`);
    }
    qc.invalidateQueries({ queryKey: ["table", "atendimentos_mensagem"] });
  }

  const sinoProps = {
    atendimentoId: id, atendimento, colsAt, nomeCliente: nome, encerrado,
    // Sino sai em nome do atendente responsável pela conversa (não de quem está com a tela aberta).
    enviar: (c: string) => {
      const resp = text(pick(atendimento, A.responsavel)) || text(usuarioId);
      const quem = nomesCliente.get(resp);
      return enviarConvite(quem ? `*${quem}:*\n${c}` : c, "Aviso de espera enviado ao cliente", resp || usuarioId);
    },
    notas, empresaId,
    onChange: () => void qc.invalidateQueries({ queryKey: ["table", "atendimentos"] }),
  };

  const linkPortal = () => `${window.location.origin}/portal?tel=${encodeURIComponent(telefonePessoa(pessoa).replace(/\D/g, ""))}`;
  async function copiarPortal() {
    await navigator.clipboard.writeText(linkPortal());
    toast.success("Link do Portal do Cliente copiado");
  }
  async function enviarPortal() {
    const primeiro = nome.split(" ")[0] || "";
    await enviarConvite(`Olá${primeiro ? ` ${primeiro}` : ""}! Você pode acompanhar este atendimento e todo o seu histórico pelo link:\n${linkPortal()}`, "Link do Portal enviado ao cliente");
  }

  function encerrarChamada() {
    if (!chamada) return;
    const c = chamada;
    setChamada(null);
    setAnotacoes("");
    setFimChamada({ c, fim: Date.now(), participantes: [...participantesRef.current] });
  }

  async function salvarRegistroChamada() {
    if (!fimChamada) return;
    const { c, fim, participantes } = fimChamada;
    const hora = (t: number) => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    const linhas = [
      `${REG_CHAMADA} ${c.video ? "de vídeo" : "de áudio"}`,
      `Início: ${hora(c.inicio)} · Término: ${hora(fim)} · Duração: ${duracao(fim - c.inicio)}`,
      `Iniciada por: ${c.iniciador || "Atendente"}`,
      `Participantes: ${[c.iniciador || "Atendente", ...participantes].join(", ")}${participantes.length ? "" : " (ninguém mais entrou)"}`,
    ];
    if (anotacoes.trim()) linhas.push(`Anotações: ${anotacoes.trim()}`);
    setFimChamada(null);
    await registrarInterna(linhas.join("\n"));
  }

  async function anexar(original: File, legenda = "") {
    const file = await comprimirImagem(original, "chat");
    if (file.size > LIMITE_ARQUIVO) {
      toast.error(`O arquivo "${file.name}" tem ${mb(file.size)}. O limite é ${mb(LIMITE_ARQUIVO)}.`);
      return;
    }
    setEnviando(true);
    const path = `${empresaId ?? "geral"}/${id}/${Date.now()}-${file.name.replace(/[^\w.-]/g, "_")}`;
    const up = await supabase.storage.from("chat_media").upload(path, file, file.type ? { contentType: file.type } : undefined);
    setEnviando(false);
    if (up.error) {
      toast.error(/exceeded|maximum allowed size|too large/i.test(up.error.message)
        ? `O arquivo tem ${mb(file.size)} e passou do limite do armazenamento. Rode o script de atendimentos (reações e histórico) para liberar até 100 MB.`
        : `Não foi possível enviar o arquivo: ${up.error.message}`);
      return;
    }
    const url = supabase.storage.from("chat_media").getPublicUrl(path).data.publicUrl;
    let tipo = file.type.startsWith("image/") ? "imagem" : file.type.startsWith("audio/") ? "audio" : file.type.startsWith("video/") ? "video" : "documento";
    if (tipo === "video" && file.size > LIMITE_VIDEO_WHATS) {
      tipo = "documento"; // o WhatsApp recusa vídeo grande como vídeo; como arquivo chega inteiro, sem perder qualidade
      toast.info(`Vídeo com ${mb(file.size)}: enviado como arquivo para chegar sem cortes no WhatsApp.`);
    }
    await enviar(legenda, {
      url_midia: url, midia_url: url, tipo_midia: tipo, tipo, nome_arquivo: file.name,
    });
  }

  async function encerrar() {
    const et = etapaEncerrado(etapas, text(pick(atendimento, A.kanban)));
    if (!et && !colsAt?.includes("encerrado_em")) {
      toast.error("Aplique o script de correção dos atendimentos para encerrar sem etapa de encerramento.");
      return;
    }
    await pesquisa.pedir({
      atendimento, pessoa, instancia,
      executar: () => atualizarAtendimento({ ...(et ? etapaPayload(rowId(et), etapas) : {}), ...(colsAt?.includes("encerrado_em") ? { encerrado_em: new Date().toISOString() } : {}), ...(usuarioId ? { usuario_responsavel_id: usuarioId } : {}) }, "Atendimento encerrado."),
    });
  }

  /** Spam: bloqueia o número e encerra sem pesquisa de satisfação. */
  async function bloquearSpam() {
    const tel = telefonePessoa(pessoa);
    const motivo = await perguntar({ title: "Bloquear contato", description: "Mensagens deste número passam a ser ignoradas e o atendimento é encerrado.", defaultValue: "Spam", placeholder: "Motivo", confirmText: "Bloquear" });
    if (motivo === null) return;
    const ok = await bloquearContato({ empresaId, telefone: tel, nome: text(pick(pessoa ?? {}, ["nome", "razao_social"])), motivo, usuarioId });
    if (!ok) return;
    void qc.invalidateQueries({ queryKey: ["atendimentos-bloqueios"] });
    const et = etapaEncerrado(etapas, text(pick(atendimento, A.kanban)));
    if (!encerrado && (et || colsAt?.includes("encerrado_em"))) await atualizarAtendimento({ ...(et ? etapaPayload(rowId(et), etapas) : {}), ...(colsAt?.includes("encerrado_em") ? { encerrado_em: new Date().toISOString() } : {}) }, "Contato bloqueado e atendimento encerrado.");
    else toast.success("Contato bloqueado.");
  }

  async function reabrir() {
    const et = etapaHumano(etapas, text(pick(atendimento, A.kanban)));
    if (!et) { setMoverAberto(true); return; }
    await atualizarAtendimento(
      { modo: "Humano", modo_atendimento: "Humano", usuario_responsavel_id: usuarioId, encerrado_em: null, ...etapaPayload(rowId(et), etapas) },
      "Atendimento reaberto no mesmo protocolo.",
    );
  }

  async function assumir() {
    const et = etapaHumano(etapas, text(pick(atendimento, A.kanban)));
    const ok = await atualizarAtendimento(
      { modo: "Humano", modo_atendimento: "Humano", usuario_responsavel_id: usuarioId, ...(et ? etapaPayload(rowId(et), etapas) : {}) },
      "Você assumiu o atendimento.",
    );
    // Em Triagem não há departamento: pede o destino para o chamado ganhar etapa, SLA e métricas.
    if (ok && !text(pick(atendimento, A.kanban))) {
      toast.info("Escolha o departamento e a etapa deste atendimento.");
      setMoverAberto(true);
    }
    if (ok && usuarioId !== undefined) {
      await supabase.from("atendimentos_participantes").insert({ atendimento_id: id, usuario_id: usuarioId });
      qc.invalidateQueries({ queryKey: ["table", "atendimentos_participantes"] }); void qc.invalidateQueries({ queryKey: ["table", "atendimentos", "painel"] });
    }
  }

  // Devolve a conversa ao robô: a próxima mensagem do cliente reinicia o fluxo automático.
  async function devolverRobo() {
    const ok = await atualizarAtendimento(
      { modo: "IA", modo_atendimento: "IA", usuario_responsavel_id: null },
      "Atendimento devolvido para o robô.",
    );
    if (!ok) return;
    const { error } = await supabase.from("fluxos_execucoes").delete().eq("atendimento_id", id);
    if (error) console.warn("devolverRobo: execuções", error.message);
    const quem = autores.get(text(usuarioId)) || "Atendente";
    await registrarInterna(`🤖 ${quem} devolveu o atendimento para o robô.`);
  }

  // Exclui o atendimento e tudo que está atrelado a ele (função no banco, em uma única transação).
  async function excluirAtendimento() {
    setExcluindo(true);
    const { error } = await supabase.rpc("excluir_atendimento" as never, { p_id: id } as never);
    setExcluindo(false);
    if (error) {
      toast.error(`Não foi possível excluir: ${error.message}`);
      return;
    }
    setExcluirAberto(false);
    toast.success("Atendimento excluído.");
    onVoltar();
    qc.invalidateQueries({ queryKey: ["table"] });
  }


  return (
    <section className="flex min-w-0 flex-1 flex-col bg-background">
      <header aria-label="Cabeçalho do atendimento" className="grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-2 border-b border-border bg-card px-3 py-2 md:flex md:min-h-16">
        <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0 md:hidden" onClick={onVoltar} aria-label="Voltar">
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <button type="button" onClick={onTogglePainel} aria-label={`Ver contato: ${nome}`} aria-expanded={painelAberto}
          className="flex min-h-11 min-w-0 items-center gap-2 rounded-md text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring md:hidden">
          <Avatar className="h-10 w-10 shrink-0">
            {fotoPessoa(pessoa) && <AvatarImage src={fotoPessoa(pessoa)} alt="" />}
            <AvatarFallback>{iniciais(nome)}</AvatarFallback>
          </Avatar>
          <span className="flex min-w-0 flex-col gap-1">
            <span className="min-w-0 [overflow-wrap:anywhere] text-sm font-semibold text-foreground">{nome}</span>
            <AvaliacaoSelo atendimento={atendimento} encerrado={encerrado} />
          </span>
        </button>
        <Avatar className="hidden h-10 w-10 shrink-0 md:flex">
          {fotoPessoa(pessoa) && <AvatarImage src={fotoPessoa(pessoa)} alt={nome} />}
          <AvatarFallback>{iniciais(nome)}</AvatarFallback>
        </Avatar>
        <div className="col-span-3 min-w-0 md:flex-1">
          <div className="flex min-w-0 items-center gap-2 md:hidden">
            <ProtocoloBadge protocolo={atendimento?.["protocolo"]} discreto className="h-11 shrink-0" />
            {bloqueio && <SeloBloqueado motivo={bloqueio.motivo} />}
            {ia && !encerrado && <span className="inline-flex shrink-0 items-center gap-1 text-xs text-primary"><Bot className="h-3 w-3" /> IA</span>}
          </div>
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-xs md:hidden">
            <span className="min-w-0 [overflow-wrap:anywhere]"><span className="text-muted-foreground">Kanban: </span>{kanban ? text(pick(kanban, ["nome", "descricao"])) : "Triagem"}</span>
            <span className="min-w-0 [overflow-wrap:anywhere]"><span className="text-muted-foreground">Fila: </span>{status}</span>
          </div>
          <div className="hidden min-w-0 items-center gap-2 md:flex">
            {pessoa?.["is_group"] === true && <Users className="h-4 w-4 shrink-0 text-muted-foreground" aria-label="Grupo" />}
            <span className="min-w-0 truncate font-semibold text-foreground">{nome}</span>
            <ProtocoloBadge protocolo={atendimento?.["protocolo"]} className="shrink-0" />
          </div>
          <div className="hidden min-w-0 items-center gap-1.5 text-xs text-muted-foreground md:mt-0.5 md:flex md:flex-nowrap md:overflow-hidden md:whitespace-nowrap">
            {kanban ? <span className="truncate">{text(pick(kanban, ["nome", "descricao"]))}</span> : <span className="truncate italic">Triagem</span>}
            {instancia && <Badge variant="outline" title="Linha de WhatsApp" className="min-w-0 max-w-full whitespace-normal break-words px-1.5 text-[10px] md:h-5 md:shrink-0 md:whitespace-nowrap">📱 {text(pick(instancia, ["nome", "descricao"]))}</Badge>}
            <Badge variant={encerrado ? "secondary" : "outline"} className="min-w-0 max-w-full whitespace-normal break-words px-1.5 text-[10px] md:h-5 md:max-w-40 md:shrink-0 md:truncate">
              {status}
            </Badge>
            <AvaliacaoSelo atendimento={atendimento} encerrado={encerrado} />
            {bloqueio && <SeloBloqueado motivo={bloqueio.motivo} />}
            {ia && !encerrado && (
              <span className="inline-flex shrink-0 items-center gap-1 text-primary"><Bot className="h-3 w-3" /> IA</span>
            )}
          </div>
        </div>
        <div className="col-start-3 row-start-1 flex min-w-0 items-center justify-end gap-1 md:shrink-0 md:justify-start">
        <div className="flex shrink-0 items-center gap-0 md:gap-1 [&_button]:max-md:h-11 [&_button]:max-md:w-11">
        <SinoBotao {...sinoProps} open={sinoAberto} onOpenChange={setSinoAberto} />
        {chamada && (
          <ChamadaFlutuante
            chamada={chamada}
            nome={nomesCliente.get(text(usuarioId)) || "Atendente"}
            titulo={`Chamada com ${nome}`}
            onEncerrar={encerrarChamada}
            onParticipante={(n) => participantesRef.current.add(n)}
            onGravacao={(a) => void transcreverGravacao(a)}
          />
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Mais ações" title="Mais ações"><MoreVertical className="h-5 w-5" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56 max-md:[&_[role=menuitem]]:min-h-11">
            <DropdownMenuLabel>Atendimento</DropdownMenuLabel>
            <DropdownMenuItem onSelect={onTransferir}><ArrowRightLeft className="mr-2 h-4 w-4" /> Transferir atendimento</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setMoverAberto(true)}><MoveRight className="mr-2 h-4 w-4" /> Mover etapa</DropdownMenuItem>
            {!encerrado && <DropdownMenuItem onSelect={() => setSinoAberto(true)}><Bell className="mr-2 h-4 w-4" /> Sino de espera</DropdownMenuItem>}
            {!encerrado && !ia && <DropdownMenuItem onSelect={() => void devolverRobo()}><Bot className="mr-2 h-4 w-4" /> Devolver para o Robô</DropdownMenuItem>}
            {!encerrado && !chamada && <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Comunicação</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => iniciarChamada(true)}><Video className="mr-2 h-4 w-4" /> Chamada de vídeo e áudio</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => iniciarChamada(false)}><Phone className="mr-2 h-4 w-4" /> Chamada apenas de áudio</DropdownMenuItem>
            </>}
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Cliente e registros</DropdownMenuLabel>
            <DropdownMenuItem className="md:hidden" onSelect={onTogglePainel}><Users className="mr-2 h-4 w-4" /> {painelAberto ? "Fechar dados do contato" : "Dados do contato"}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => { setOsInicial(null); setOsAberta(true); }}><Wrench className="mr-2 h-4 w-4" /> Abrir ordem de manutenção</DropdownMenuItem>
            {usaAgentes && <DropdownMenuItem onSelect={() => setDiagnosticoAberto(true)}><ServerCog className="mr-2 h-4 w-4" /> Diagnóstico do servidor</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => void enviarPortal()} disabled={!telefonePessoa(pessoa)}><Send className="mr-2 h-4 w-4" /> Enviar link do Portal</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void copiarPortal()} disabled={!telefonePessoa(pessoa)}><Link2 className="mr-2 h-4 w-4" /> Copiar link do Portal</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Encerramento e restrições</DropdownMenuLabel>
            {!encerrado && (
              <DropdownMenuItem onSelect={() => void encerrar()}><CheckCircle2 className="mr-2 h-4 w-4" /> Encerrar atendimento</DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => void bloquearSpam()} disabled={!telefonePessoa(pessoa) || !!bloqueio} className="text-destructive focus:text-destructive"><Ban className="mr-2 h-4 w-4" /> Bloquear contato (spam)</DropdownMenuItem>
            {perms.canDelete && (
              <DropdownMenuItem onSelect={() => setExcluirAberto(true)} className="text-destructive focus:text-destructive">
                <Trash2 className="mr-2 h-4 w-4" /> Excluir atendimento
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="icon" className="hidden md:inline-flex" onClick={onTogglePainel} aria-expanded={painelAberto}
          aria-label={painelAberto ? "Fechar dados do contato" : "Exibir dados do contato"} title={painelAberto ? "Fechar dados do contato" : "Exibir dados do contato"}>
          {painelAberto ? <PanelRightClose className="h-5 w-5" /> : <PanelRightOpen className="h-5 w-5" />}
        </Button>
        {usaAgentes && (
          <EnviarDiagnosticoDialog
            open={diagnosticoAberto} onOpenChange={setDiagnosticoAberto} atendimentoId={text(id)}
            condominioId={text(pessoa?.["parceiro_id"])} primeiroNome={nome.split(" ")[0] || ""} temTelefone={!!telefonePessoa(pessoa)}
            enviar={(conteudo, ok) => enviarConvite(conteudo, ok)}
            onAbrirOs={(inicial) => { setDiagnosticoAberto(false); setOsInicial({ ...inicial, pessoa_id: text(rowId(pessoa ?? {})), atendimento_id: text(id) }); setOsAberta(true); }}
          />
        )}
        <ManutencaoSheet
          open={osAberta}
          onOpenChange={setOsAberta}
          record={null}
          inicial={osAberta ? osInicial ?? {
            tipo: "corretiva",
            atendimento_id: id,
            pessoa_id: text(rowId(pessoa ?? {})),
            parceiro_id: text(pessoa?.["parceiro_id"]),
            descricao: text(pick([...mensagens].reverse().find((m) => isCliente(m)) ?? {}, ["mensagem", "conteudo", "texto"])),
          } : undefined}
          onSaved={(os) => {
            void supabase.from("atendimentos_mensagem").insert(
              filterPayload({ atendimento_id: id, mensagem: `🔧 Ordem de manutenção ${text(os["numero"])} aberta.`, conteudo: `🔧 Ordem de manutenção ${text(os["numero"])} aberta.`, texto: `🔧 Ordem de manutenção ${text(os["numero"])} aberta.`, tipo: "texto", msg_interna: true, usuario_id: usuarioId, empresa_id: empresaId }, colsMsg),
            ).then(() => qc.invalidateQueries({ queryKey: ["table", "atendimentos_mensagem", "at", id] }));
          }}
        />
        <AlertDialog open={excluirAberto} onOpenChange={(o) => !excluindo && setExcluirAberto(o)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Excluir atendimento?</AlertDialogTitle>
              <AlertDialogDescription>
                Deseja excluir este atendimento permanentemente? Todas as mensagens, anotações internas, etiquetas, participantes, checklists e o andamento do robô serão removidos. Esta ação não poderá ser desfeita.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={excluindo}>Cancelar</AlertDialogCancel>
              <Button variant="destructive" disabled={excluindo} onClick={excluirAtendimento}>
                {excluindo ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Trash2 className="mr-1 h-4 w-4" />} Sim, excluir tudo
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        </div>
        </div>
      </header>
      <SinoTarja {...sinoProps} />

      <div className="flex-1 space-y-2 overflow-y-auto px-3 py-4 sm:px-6">
        {isLoading && <p className="text-center text-sm text-muted-foreground">Carregando mensagens…</p>}
        {!isLoading && mensagens.length === 0 && (
          <p className="text-center text-sm text-muted-foreground">Nenhuma mensagem nesta conversa.</p>
        )}
        <div className="flex justify-center">
          <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => setVerAnteriores((v) => !v)} disabled={carregandoAnteriores}>
            {carregandoAnteriores ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Clock className="mr-1 h-3.5 w-3.5" />}
            {verAnteriores ? "Ocultar conversas anteriores" : "Ver conversas anteriores deste contato"}
          </Button>
        </div>
        {verAnteriores && !carregandoAnteriores && blocosAnteriores.length === 0 && (
          <p className="text-center text-xs text-muted-foreground">Nenhuma conversa anterior deste contato.</p>
        )}
        {verAnteriores && blocosAnteriores.map((g, gi) => (
          <div key={gi} className="space-y-2 opacity-80">
            <p className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <span className="h-px flex-1 bg-border" />
              <Lock className="h-3 w-3" /> Protocolo {g.protocolo ? `#${g.protocolo}` : "anterior"}
              {g.fim ? ` · encerrado em ${new Date(g.fim).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}` : ""}
              <span className="h-px flex-1 bg-border" />
            </p>
            {g.msgs.map((m) => <Balao key={`ant-${text(rowId(m))}`} m={m} autores={autores} nomesEquipe={nomesEquipe} colsMsg={colsMsg} usuarioId={usuarioId} original={originalDe.get(text(rowId(m)))} onResponder={(c) => setRespondendo(c)} />)}
          </div>
        ))}
        {verAnteriores && blocosAnteriores.length > 0 && (
          <p className="flex items-center gap-2 text-[11px] font-semibold text-primary">
            <span className="h-px flex-1 bg-primary/30" /> Atendimento atual <span className="h-px flex-1 bg-primary/30" />
          </p>
        )}
        {linhaTempo.map((it) =>
          it.tipo === "ck"
            ? <ChecklistEventoCard key={`ck-${text(rowId(it.row))}`} c={it.row} />
            : <Balao key={text(rowId(it.row))} m={it.row} autores={autores} nomesEquipe={nomesEquipe} colsMsg={colsMsg} usuarioId={usuarioId} original={originalDe.get(text(rowId(it.row)))} onResponder={(c) => setRespondendo(c)}
                onEditarWhats={(zid, t) => editarMensagemZapi(instancia, telefonePessoa(pessoa), zid, comAssinatura(t))}
                onApagarWhats={(zid, owner) => apagarMensagemZapi(instancia, telefonePessoa(pessoa), zid, owner)}
                onReagirWhats={(zid, e) => reagirMensagemZapi(instancia, telefonePessoa(pessoa), zid, e)} />,
        )}
        <div ref={fimRef} />
      </div>

      <footer className="border-t border-border bg-card p-3">
        {presenca && (
          <div className="mb-2 flex items-center gap-2 px-1 text-xs italic text-primary" aria-live="polite">
            <span className="flex gap-0.5">
              {[0, 150, 300].map((d) => (
                <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary" style={{ animationDelay: `${d}ms` }} />
              ))}
            </span>
            {presenca === "recording" ? "Cliente está a gravar áudio..." : "Cliente está a escrever..."}
          </div>
        )}
        {!encerrado && duplicados.length > 0 && (
          <div role="alert" className="mb-2 rounded-md border border-amber-400/60 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            <span className="font-medium">Atenção: este contato tem outro chamado aberto. </span>
            {duplicados.map((d, i) => (
              <span key={d.id}>
                {i > 0 && ", "}
                <Link to="/atendimentos" search={{ id: d.id }} className="font-medium underline underline-offset-2">
                  #{d.protocolo ?? ""} ({d.departamento || (d.modo === "IA" ? "Triagem" : "sem departamento")})
                </Link>
              </span>
            ))}
            <span>. Abra e encerre o que sobrou para não dividir a conversa.</span>
          </div>
        )}
        {(ia || !souResponsavel) && !encerrado && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-md bg-muted px-3 py-2 text-sm">
            <span className="text-muted-foreground">
              {ia ? "A IA está conduzindo esta conversa." : "Outro atendente é o responsável."}
            </span>
            <Button size="sm" onClick={assumir}><Hand className="mr-1 h-4 w-4" /> Assumir atendimento</Button>
          </div>
        )}
        {encerrado ? (
          <div className="flex items-center justify-between gap-2 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
            <span>Atendimento encerrado. Você pode reabrir no mesmo protocolo.</span>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => void reabrir()}>
                <CheckCircle2 className="mr-1 h-4 w-4" /> Reabrir protocolo
              </Button>
              <Button size="sm" variant="outline" onClick={() => setMoverAberto(true)}>
                <MoveRight className="mr-1 h-4 w-4" /> Mover etapa
              </Button>
            </div>
          </div>
        ) : (
        <>
        {sugestoes.length > 0 && (
          <div className="mb-2 max-h-48 overflow-y-auto rounded-md border border-border bg-popover">
            {sugestoes.map((n) => (
              <button
                key={text(rowId(n))}
                type="button"
                className="block w-full px-3 py-2 text-left text-sm hover:bg-accent"
                onClick={() => setTexto(text(n["descricao"]))}
              >
                <span className="font-medium text-primary">/{text(n["atalho"])}</span>{" "}
                <span className="text-muted-foreground">{text(n["descricao"]).slice(0, 90)}</span>
              </button>
            ))}
          </div>
        )}
        {pendentes.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2 rounded-md border border-border bg-muted/40 p-2" aria-label="Arquivos para enviar">
            {pendentes.map((p, i) => (
              <div key={p.url} className="relative h-20 w-20 overflow-hidden rounded-md border border-border bg-background">
                {p.file.type.startsWith("image/") ? (
                  <img src={p.url} alt={`Prévia ${i + 1}`} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-1 p-1 text-center text-[10px] text-muted-foreground"><FileText className="h-5 w-5" /><span className="line-clamp-2 break-all">{p.file.name}</span></div>
                )}
                <button type="button" aria-label="Remover arquivo" onClick={() => setPendentes((a) => a.filter((x) => x.url !== p.url))}
                  className="absolute right-0.5 top-0.5 rounded-full bg-background/90 p-0.5 text-foreground shadow"><X className="h-3 w-3" /></button>
              </div>
            ))}
            <p className="w-full text-xs text-muted-foreground">Escreva uma legenda (opcional) e clique em Enviar. A legenda vai na primeira imagem.</p>
          </div>
        )}
        {respondendo && <FaixaResposta citacao={respondendo} onCancelar={() => setRespondendo(null)} />}
        {(ofuscacao ? texto === ofuscacao.depois : sensiveis.length > 0) && (
          <div className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
            <EyeOff className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="text-muted-foreground">
              Detectei {descreverSensiveis(ofuscacao ? ofuscacao.itens : sensiveis)} nesta mensagem.
            </span>
            {ofuscacao && texto === ofuscacao.depois ? (
              <>
                <span className="inline-flex items-center gap-1 font-medium text-primary"><ShieldCheck className="h-4 w-4" /> Ofuscado</span>
                <Button size="sm" variant="ghost" onClick={desfazerOfuscacao}>Desfazer</Button>
              </>
            ) : (
              <Button size="sm" variant="outline" onClick={ofuscarAgora}>Ofuscar</Button>
            )}
          </div>
        )}
        <div className={cn("rounded-xl border border-input bg-background focus-within:ring-2 focus-within:ring-ring", interna && "bg-warning/15")}>
          <Textarea
            value={texto}
            ref={(el) => { if (el) { el.style.height = "auto"; el.style.height = `${Math.min(Math.max(el.scrollHeight, 64), 220)}px`; } }}
            onChange={(e) => { setTexto(e.target.value); const el = e.currentTarget; el.style.height = "auto"; el.style.height = `${Math.min(Math.max(el.scrollHeight, 64), 220)}px`; }}
            onPaste={(e) => {
              const arquivos = Array.from(e.clipboardData.items)
                .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
                .map((it) => it.getAsFile())
                .filter((f): f is File => !!f);
              if (!arquivos.length || enviando) return;
              e.preventDefault();
              adicionarPendentes(arquivos.map((f, i) => new File([f], `imagem-${Date.now()}-${i}.${f.type.split("/")[1] || "png"}`, { type: f.type })));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void enviarTudo();
              }
            }}
            rows={3}
            onFocus={() => setTimeout(() => fimRef.current?.scrollIntoView({ block: "end" }), 300)}
            placeholder={interna ? "Nota interna (só a equipe vê)…" : "Digite uma mensagem ou / para respostas rápidas"}
            className="block max-h-56 min-h-16 w-full resize-none overflow-y-auto rounded-t-xl rounded-b-none border-0 bg-transparent px-3 py-2 text-sm leading-5 shadow-none focus-visible:ring-0"
          />
          <div className="flex flex-wrap items-center gap-1 px-1 pb-1">
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Emojis"><Smile className="h-4 w-4" /></Button>
            </PopoverTrigger>
            <PopoverContent className="grid w-72 grid-cols-8 gap-1 p-2" align="start">
              {EMOJIS.map((e) => (
                <button key={e} type="button" className="rounded p-1 text-xl hover:bg-accent" onClick={() => setTexto((t) => t + e)}>
                  {e}
                </button>
              ))}
            </PopoverContent>
          </Popover>
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Anexar" onClick={() => fileRef.current?.click()}>
            <Paperclip className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Anexar documentos do HUB" tooltip="Documentos do HUB" disabled={enviando || encerrado} onClick={() => setDocumentosAberto(true)}>
            <Paperclip className="h-4 w-4 text-warning" />
          </Button>
          <UploadInfo perfil="chat" arquivos className="h-8 w-8 shrink-0" />
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            accept="image/*,audio/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.txt"
            onChange={(e) => {
              const fs = Array.from(e.target.files ?? []);
              if (fs.length) adicionarPendentes(fs);
              e.target.value = "";
            }}
          />
            <div className="ml-auto" />
            {texto.trim() || pendentes.length ? (
              <Button size="icon" className="h-8 w-8 shrink-0" onClick={() => void enviarTudo()} disabled={enviando} aria-label="Enviar">
                {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </Button>
            ) : (
              <GravadorAudio compacto disabled={enviando} onGravado={(f) => void anexar(f)} />
            )}
          </div>
        </div>
        <div className="mt-2 flex items-center gap-2">
          <Switch id="nota-interna" checked={interna} onCheckedChange={setInterna} />
          <Label htmlFor="nota-interna" className="flex items-center gap-1 text-xs text-muted-foreground">
            <Lock className="h-3 w-3" /> Nota interna (apenas equipe)
          </Label>
        </div>
        </>
        )}
      </footer>

      <Dialog open={!!fimChamada} onOpenChange={(v) => { if (!v) void salvarRegistroChamada(); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Chamada encerrada</DialogTitle></DialogHeader>
          {fimChamada && (
            <div className="space-y-3 text-sm">
              <p className="text-muted-foreground">
                Duração {duracao(fimChamada.fim - fimChamada.c.inicio)} · Participantes:{" "}
                {[fimChamada.c.iniciador || "Atendente", ...fimChamada.participantes].join(", ")}
              </p>
              <div className="space-y-1">
                <Label htmlFor="anot-chamada">Anotações da chamada</Label>
                {transcrevendo && <p className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> Transcrevendo e resumindo a gravação com IA…</p>}
                <Textarea id="anot-chamada" rows={transcrevendo ? 5 : 10} value={anotacoes} onChange={(e) => setAnotacoes(e.target.value)} placeholder="Resuma o que foi tratado, combinados e pendências…" autoFocus />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button disabled={transcrevendo} onClick={() => void salvarRegistroChamada()}>Salvar no histórico</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <MoverDialog
        open={moverAberto}
        onOpenChange={setMoverAberto}
        atendimento={atendimento}
        kanbans={kanbans}
        etapas={etapas}
        onSalvar={(kanbanId, etapaId) => {
          const plano = planoMudancaDepartamento({ origem: text(pick(atendimento, A.kanban)), destino: kanbanId, responsavel: text(pick(atendimento, A.responsavel)), usuarioId: text(usuarioId) });
          const executar = async () => {
            // Transferência: preserva a participação enquanto ainda há acesso à origem.
            // Saída da Triagem não depende disso — quem assumiu segue responsável.
            if (plano.exigeParticipacao || plano.tentaParticipacao) {
              const { error } = await supabase.from("atendimentos_participantes").insert({ atendimento_id: id, usuario_id: usuarioId });
              if (error && error.code !== "23505") {
                console.error("participação no atendimento", error.code, error.message);
                if (plano.exigeParticipacao) { toast.error(avisoParticipacaoRecusada(error)); return false; }
              }
            }
            const ok = await atualizarAtendimento(
              { kanban_nome_id: kanbanId, ...etapaPayload(etapaId || null, etapas), ...(alvo?.["is_default_encerrado"] === true ? {} : { encerrado_em: null, modo: "Humano", modo_atendimento: "Humano" }), ...(plano.liberaResponsavel ? { usuario_responsavel_id: null } : {}) },
              plano.transferencia ? "Atendimento transferido de departamento." : plano.classificacao ? "Atendimento direcionado ao departamento." : "Atendimento movido.",
            );
            if (ok && plano.avisaEquipe) dispararPush(); // avisa a nova equipe no celular, mesmo com o app fechado
            if (ok && plano.trocou) {
              qc.invalidateQueries({ queryKey: ["table", "atendimentos_participantes"] }); void qc.invalidateQueries({ queryKey: ["table", "atendimentos", "painel"] });
              const destino = text(pick(kanbans.find((k) => text(rowId(k)) === kanbanId), ["nome", "descricao"]));
              const quem = autores.get(text(usuarioId)) || "Atendente";
              await registrarInterna(plano.transferencia ? `↪️ ${quem} transferiu o atendimento para ${destino}.` : `🗂️ ${quem} direcionou o atendimento para ${destino}.`);
            }
            return ok;
          };
          const alvo = etapas.find((e) => text(rowId(e)) === etapaId);
          const vaiEncerrar = !!alvo && isEncerrado({ kanban_etapa_id: rowId(alvo) }, etapas) && !encerrado;
          const mover = () => (vaiEncerrar ? pesquisa.pedir({ atendimento, pessoa, instancia, executar }) : executar());
          const acao = alvo && checklist.precisa(alvo) ? checklist.exigir({ atendimento, etapa: alvo, executar: mover }) : mover();
          return acao.then((ok) => ok && setMoverAberto(false));
        }}
      />
      <Dialog open={documentosAberto} onOpenChange={setDocumentosAberto}><DialogContent className="max-w-2xl"><DialogHeader><DialogTitle>Documentos do HUB</DialogTitle></DialogHeader>
        <BibliotecaDocumentos selecionar={async (docs) => {
          if (docs.length + pendentes.length > 10) throw new Error("Selecione até 10 anexos por envio.");
          // Todos os arquivos são obtidos antes de alterar a conversa; nada privado vira URL permanente.
          const files = await Promise.all(docs.map(async (d) => {
            const r = await fetch(await urlAssinada(d.arquivo_url));
            if (!r.ok) throw new Error(`Não foi possível obter ${d.titulo}.`);
            return new File([await r.blob()], d.nome_arquivo, { type: r.headers.get("content-type") ?? "application/octet-stream" });
          }));
          adicionarPendentes(files); setDocumentosAberto(false);
        }} />
      </DialogContent></Dialog>
      {pesquisa.dialog}
      {checklist.dialog}
    </section>
  );
}

function VistoLeitura({ status }: { status: string }) {
  if (status === "lido") return <CheckCheck className="h-3.5 w-3.5 text-lido" aria-label="Lido" />;
  if (status === "entregue") return <CheckCheck className="h-3.5 w-3.5 opacity-70" aria-label="Entregue" />;
  if (status === "enviado") return <Check className="h-3.5 w-3.5 opacity-70" aria-label="Enviado" />;
  return null;
}

function Balao({ m, autores, nomesEquipe, colsMsg, usuarioId, original, onResponder, onEditarWhats, onApagarWhats, onReagirWhats }: {
  m: Row; autores: Map<string, string>; nomesEquipe: Map<string, string>; colsMsg: string[] | undefined; usuarioId: string | number | null | undefined; original?: string | undefined; onResponder: (c: Citacao) => void;
  onEditarWhats?: (zid: string, t: string) => Promise<unknown>;
  onApagarWhats?: (zid: string, owner: boolean) => Promise<unknown>;
  onReagirWhats?: (zid: string, emoji: string) => Promise<unknown>;
}) {
  const pNome = text(m["participante_grupo_nome"]);
  const pTel = text(m["participante_grupo_telefone"]);
  const participante = pNome && pTel ? `${pNome} · ${pTel}` : pNome || pTel;
  const interna = m["msg_interna"] === true || m["interna"] === true || m["nota_interna"] === true;
  const cliente = !interna && isCliente(m);
  const tipo = tipoMidia(m);
  const url = pick<string>(m, M.midia);
  const corpo = text(pick(m, M.texto));
  const hora = dataDe(m, M.data)?.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const uid = text(pick(m, M.usuario));
  const robo = /ia|bot|robo/.test(text(m["remetente_tipo"]).toLowerCase());
  const autor = cliente ? "" : (uid && (interna ? autores : nomesEquipe).get(uid)) || (interna ? "" : robo ? "🤖 Robô" : "Sistema");
  const qc = useQueryClient();
  const [menu, setMenu] = useState(false);
  const [mostraOriginal, setMostraOriginal] = useState(false);
  const [apagando, setApagando] = useState(false);
  const mid = rowId(m);
  const tirarDaTela = () => {
    APAGADAS.add(text(mid));
    qc.setQueriesData<Row[]>({ queryKey: ["table", "atendimentos_mensagem", "at"] }, (old) =>
      Array.isArray(old) ? old.filter((x) => text(rowId(x)) !== text(mid)) : old,
    );
    qc.invalidateQueries({ queryKey: ["table", "atendimentos_mensagem", "ultimas"] });
  };
  async function apagarParaMim() {
    setApagando(true);
    const { error } = await supabase.from("atendimentos_mensagem").update({ oculta_para_atendente: true }).eq("id", mid as string);
    setApagando(false);
    if (error) { toast.error(`Não foi possível apagar: ${error.message}`); return; }
    tirarDaTela();
    toast.success("Mensagem apagada para você.");
  }
  async function apagarParaTodos() {
    const zid = text(m["message_id_zapi"]);
    if (!zid) { toast.error("Esta mensagem não tem o código do WhatsApp (foi enviada antes da integração ou falhou). Use \"Apagar para mim\"."); return; }
    setApagando(true);
    try { await onApagarWhats?.(zid, true); }
    catch (e) { setApagando(false); toast.error(`O WhatsApp recusou apagar: ${(e as Error).message}`); return; }
    const marca = colsMsg?.includes("apagada_para_todos") ? { apagada_para_todos: true } : { oculta_para_atendente: true };
    const { error } = await supabase.from("atendimentos_mensagem").update(marca as never).eq("id", mid as string);
    setApagando(false);
    if (error) console.error(error);
    tirarDaTela();
    toast.success("Mensagem apagada para todos.");
  }
  const reacoes = (Array.isArray(m["reacoes"]) ? m["reacoes"] : []) as Reacao[];
  const minha = reacoes.find((r) => r.origem === "equipe" && (r.autor ?? "") === String(usuarioId ?? ""))?.emoji ?? "";
  async function reagir(emoji: string) {
    const zid = text(cliente ? m["externo_id"] : m["message_id_zapi"]);
    const novo = emoji === minha ? "" : emoji;
    if (zid && onReagirWhats) {
      try { await onReagirWhats(zid, novo); }
      catch (e) { toast.error(`O WhatsApp recusou a reação: ${(e as Error).message}`); return; }
    }
    const lista = aplicarReacao(reacoes, { emoji: novo, origem: "equipe", autor: usuarioId != null ? String(usuarioId) : null, em: new Date().toISOString() });
    qc.setQueriesData<Row[]>({ queryKey: ["table", "atendimentos_mensagem", "at"] }, (old) =>
      Array.isArray(old) ? old.map((x) => (text(rowId(x)) === text(mid) ? { ...x, reacoes: lista } : x)) : old);
    if (colsMsg?.includes("reacoes")) {
      const { error } = await supabase.from("atendimentos_mensagem").update({ reacoes: lista } as never).eq("id", mid as string);
      if (error) console.error(error);
    }
  }
  const podeReagir = !interna && !!text(cliente ? m["externo_id"] : m["message_id_zapi"]);
  async function editar() {
    const novo = await perguntar({ title: "Editar mensagem", description: "O texto será corrigido aqui e no WhatsApp do cliente.", defaultValue: corpo, placeholder: "Mensagem", confirmText: "Salvar", multiline: true });
    if (novo === null || !novo.trim() || novo === corpo) return;
    setApagando(true);
    const { error } = await supabase.from("atendimentos_mensagem").update({ mensagem: novo, conteudo: novo, texto: novo } as never).eq("id", mid as string);
    if (error) console.error(error);
    EDITADAS.set(text(mid), novo);
    qc.setQueriesData<Row[]>({ queryKey: ["table", "atendimentos_mensagem", "at"] }, (old) =>
      Array.isArray(old) ? old.map((x) => (text(rowId(x)) === text(mid) ? { ...x, mensagem: novo, conteudo: novo, texto: novo } : x)) : old);
    const zid = text(m["message_id_zapi"]);
    if (!interna && zid && onEditarWhats) {
      try { await onEditarWhats(zid, novo); } catch (e) { toast.error(`Corrigido aqui, mas o WhatsApp recusou a edição: ${(e as Error).message}`); setApagando(false); return; }
    }
    setApagando(false);
    toast.success("Mensagem editada.");
  }
  const equipe = !cliente;
  const citacao = lerCitacao(m["citacao"]);
  const responder = () =>
    onResponder({
      id: text(mid),
      autor: cliente ? text(m["nome_contato"]) || "Cliente" : interna ? "Nota interna" : autor || "Você",
      texto: corpo || text(m["nome_arquivo"]) || tipo || "Mídia",
      // Nota interna não existe no WhatsApp: sem citação nativa.
      externo: interna ? null : text(cliente ? m["externo_id"] : m["message_id_zapi"]) || null,
    });
  return (
    <div id={`msg-${text(mid)}`} className={cn("group/msg flex items-center gap-1 transition", cliente ? "justify-start" : "flex-row-reverse justify-start")}>
      <div
        onContextMenu={equipe ? (e) => { e.preventDefault(); setMenu(true); } : undefined}
        className={cn(
          "group relative min-w-0 max-w-[85%] rounded-lg px-3 py-2 text-sm shadow-sm [overflow-wrap:anywhere] sm:max-w-[70%]",
          reacoes.length > 0 && "mb-3",
          interna && "border border-warning/40 bg-warning/15 text-foreground",
          !interna && cliente && "rounded-tl-none bg-muted text-foreground",
          !interna && !cliente && "rounded-tr-none bg-primary text-primary-foreground",
          equipe && "pr-7",
        )}
      >
        {equipe && (
          <DropdownMenu open={menu} onOpenChange={setMenu}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Opções da mensagem"
                disabled={apagando}
                className="absolute right-1 top-1 rounded p-0.5 opacity-60 hover:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 data-[state=open]:opacity-100"
              >
                {apagando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MoreVertical className="h-3.5 w-3.5" />}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {(!url || !tipo || tipo === "texto") && corpo && <DropdownMenuItem onSelect={() => void editar()}><Pencil className="mr-2 h-4 w-4" /> Editar</DropdownMenuItem>}
              <DropdownMenuItem onSelect={apagarParaMim}><Trash2 className="mr-2 h-4 w-4" /> Apagar para mim</DropdownMenuItem>
              {!interna && onApagarWhats && (
                <DropdownMenuItem onSelect={apagarParaTodos} className="text-destructive focus:text-destructive">
                  <Trash2 className="mr-2 h-4 w-4" /> Apagar para todos
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {interna && (
          <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-warning">
            <Lock className="h-3 w-3" /> Nota interna{autor ? ` · ${autor}` : ""}
          </p>
        )}
        {!interna && autor && <p className="mb-0.5 text-xs font-semibold italic opacity-80">{autor}</p>}
        {citacao && <CitacaoNoBalao citacao={citacao} claro={!interna && !cliente} />}
        {participante && <p className="mb-0.5 text-[11px] font-semibold text-primary">{participante}</p>}

        {url && tipo === "imagem" && (
          <Button
            type="button" variant="ghost" aria-label="Visualizar imagem"
            className="mb-1 block h-auto max-w-full overflow-hidden p-0 hover:bg-transparent"
            onClick={() => abrirArquivo({ url, titulo: text(m["nome_arquivo"]) || "Imagem", nome: text(m["nome_arquivo"]), tipo: "image/*" })}
          >
            <img src={url} alt="Imagem" className="max-h-72 rounded-md" />
          </Button>
        )}
        {url && tipo === "figurinha" && <img src={url} alt="Figurinha" className="h-32 w-32 object-contain" />}
        {url && tipo === "audio" && <audio controls src={url} className="mb-1 max-w-full" />}
        {url && tipo === "audio" && <TranscricaoAudio mensagemId={text(mid)} url={url} salva={text(m["transcricao"])} />}
        {url && tipo === "video" && <video controls src={url} className="mb-1 max-h-72 rounded-md" />}
        {url && tipo === "documento" && (
          <Button
            type="button" variant="link"
            className="mb-1 h-auto max-w-full justify-start whitespace-normal p-0 text-left text-inherit"
            onClick={() => abrirArquivo({ url, titulo: text(m["nome_arquivo"]) || "Documento", nome: text(m["nome_arquivo"]) })}
          >
            <FileText className="h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words [overflow-wrap:anywhere]">{text(m["nome_arquivo"]) || "Abrir documento"}</span>
          </Button>
        )}
        {corpo.startsWith(REG_CHAMADA) ? <RegistroChamada corpo={corpo} /> : corpo && !(url && corpo === text(m["nome_arquivo"])) && <CorpoMsg corpo={corpo} />}
        {original && original !== corpo && (
          <div className="mt-1">
            {mostraOriginal ? (
              <p className="whitespace-pre-wrap break-words rounded bg-background/10 p-1 text-[11px] leading-4 opacity-90">{original}</p>
            ) : (
              <button type="button" className="text-[10px] underline underline-offset-2 opacity-80" onClick={() => setMostraOriginal(true)}>
                Dados ofuscados · ver original
              </button>
            )}
          </div>
        )}
        <p className="mt-1 flex items-center justify-end gap-1 text-[10px]">
          <span className="opacity-70">{hora}</span>
          {!interna && !cliente && <VistoLeitura status={text(m["status_envio"]).toLowerCase()} />}
        </p>
        {reacoes.length > 0 && (
          <div className={cn("absolute -bottom-3 flex gap-0.5 rounded-full border border-border bg-card px-1.5 py-0.5 text-xs shadow-sm", cliente ? "left-2" : "right-2")}
            aria-label={`Reações: ${reacoes.map((r) => r.emoji).join(" ")}`}>
            {reacoes.map((r, i) => <span key={i} title={r.origem === "cliente" ? "Cliente" : (r.autor && autores.get(r.autor)) || "Equipe"}>{r.emoji}</span>)}
          </div>
        )}
      </div>
      {podeReagir && (
        <Popover>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="icon" tooltip="Reagir" aria-label="Reagir"
              className="h-7 w-7 shrink-0 opacity-60 transition sm:opacity-0 sm:group-hover/msg:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100">
              <Smile className="h-3.5 w-3.5" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="z-[110] flex w-auto gap-1 p-1.5" side="top">
            {REACOES.map((e) => (
              <button key={e} type="button" aria-label={`Reagir com ${e}`} onClick={() => void reagir(e)}
                className={cn("rounded-full p-1 text-lg transition hover:scale-125 hover:bg-muted", minha === e && "bg-primary/15")}>{e}</button>
            ))}
          </PopoverContent>
        </Popover>
      )}
      <Button
        type="button" variant="ghost" size="icon" tooltip="Responder" aria-label="Responder"
        className="h-7 w-7 shrink-0 opacity-60 transition sm:opacity-0 sm:group-hover/msg:opacity-100 focus-visible:opacity-100"
        onClick={responder}
      >
        <CornerUpLeft className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}

const REG_CHAMADA = "📞 Registro de chamada";

function RegistroChamada({ corpo }: { corpo: string }) {
  const [titulo, ...resto] = corpo.split("\n");
  return (
    <div className="space-y-1">
      <p className="flex items-center gap-1 font-semibold"><Phone className="h-4 w-4" /> {titulo?.replace("📞 ", "")}</p>
      {resto.map((l, i) => {
        const [k, ...v] = l.split(": ");
        return (
          <p key={i} className="whitespace-pre-wrap break-words text-xs">
            {v.length && !l.includes(" · ") ? (<><span className="font-semibold">{k}:</span> {v.join(": ")}</>) : l}
          </p>
        );
      })}
    </div>
  );
}

function MoverDialog({
  open, onOpenChange, atendimento, kanbans, etapas, onSalvar,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  atendimento: Row;
  kanbans: Row[];
  etapas: Row[];
  onSalvar: (kanbanId: string, etapaId: string) => void;
}) {
  const [kanbanId, setKanbanId] = useState("");
  const [etapaId, setEtapaId] = useState("");
  useEffect(() => {
    if (open) {
      setKanbanId(text(pick(atendimento, A.kanban)));
      setEtapaId(text(pick(atendimento, A.etapa)));
    }
  }, [open, atendimento]);
  const etapasDoKanban = etapas
    .filter((e) => text(pick(e, ["kanban_nome_id", "kanban_id"])) === kanbanId && e["status"] !== false)
    .sort((a, b) => Number(a["ordem"] ?? 0) - Number(b["ordem"] ?? 0));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>Mover de departamento / etapa</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label>Departamento</Label>
            <Select value={kanbanId} onValueChange={(v) => { setKanbanId(v); setEtapaId(""); }}>
              <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
              <SelectContent>
                {kanbans.map((k) => (
                  <SelectItem key={text(rowId(k))} value={text(rowId(k))}>{text(pick(k, ["nome", "descricao"]))}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Etapa</Label>
            <Select value={etapaId} onValueChange={setEtapaId} disabled={!kanbanId}>
              <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
              <SelectContent>
                {etapasDoKanban.map((e) => (
                  <SelectItem key={text(rowId(e))} value={text(rowId(e))}>{text(pick(e, ["descricao", "nome"]))}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button disabled={!kanbanId} onClick={() => onSalvar(kanbanId, etapaId)}>Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Texto da mensagem; convites de chamada viram cartão com botão "Entrar na chamada". */
function CorpoMsg({ corpo }: { corpo: string }) {
  const link = corpo.match(/https?:\/\/[^\s]+\/chamada\/atendeai-[a-z0-9]+[^\s]*/)?.[0];
  if (!link) return <p className="whitespace-pre-wrap break-words"><Linkify text={corpo} /></p>;
  const video = !link.includes("audio=1");
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-1 font-medium">
        {video ? <Video className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
        {corpo.split("\n")[0]?.replace(/Toque no link para entrar:?/, "").trim()}
      </p>
      <Button asChild size="sm" variant="secondary" className="w-full">
        <a href={link} target="_blank" rel="noreferrer">Entrar na chamada</a>
      </Button>
    </div>
  );
}
