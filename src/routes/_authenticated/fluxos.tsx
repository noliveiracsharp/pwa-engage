import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ReactFlow, Background, Controls, MiniMap, Handle, Position, addEdge,
  useNodesState, useEdgesState, ReactFlowProvider, useReactFlow,
  BaseEdge, EdgeLabelRenderer, getBezierPath, NodeResizer, Panel, SelectionMode,
  type Node, type Edge, type Connection, type NodeProps, type EdgeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  Bot, Clock, GitBranch, Hourglass, KanbanSquare, ListOrdered, MessageSquare,
  MessageCircleQuestion, PhoneForwarded, Plus, Save, Trash2, UserPlus, Workflow, Zap, PenLine, CircleStop, Globe, Code2, Building2, X, FlaskConical, Upload, Copy, Play,
  Split, FileText, PanelLeftClose, PanelLeftOpen, Search, StickyNote, BoxSelect, Hand,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { COMANDOS_PADRAO, MENSAGENS_PADRAO } from "@/lib/comandos-fluxo";
import { Switch } from "@/components/ui/switch";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SlidersHorizontal } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { pick, type Row } from "@/lib/row";
import { corEtapa } from "@/lib/kanban-cores";
import { IaPropriedades } from "@/components/fluxos/IaPropriedades";
import { SimuladorFluxo } from "@/components/fluxos/SimuladorFluxo";
import { TesteHttp } from "@/components/fluxos/TesteHttp";
import { PainelEntrada } from "@/components/fluxos/PainelEntrada";
import { ModelosHttp, useModelosHttp } from "@/components/fluxos/ModelosHttp";
import { dadosModeloPadrao } from "@/lib/fluxos-http-modelos";
import { configRepeticao } from "@/lib/fluxos-externo";
import {
  CATALOGO, dadosPadrao, nomeTipo, resumoNo, saidasDoNo, temEntrada,
  type CategoriaNo, type DadosNo, type TipoNo,
  CAMPOS_CNPJ,
} from "@/lib/fluxos";
import { confirmar, perguntar } from "@/components/layout/DialogoGlobal";
import { createContext, useContext } from "react";
import { CampoVariaveis } from "@/components/ui/campo-variaveis";
import type { VariavelDef } from "@/lib/variaveis";
import { tagDoKanban } from "@/lib/qr-direto";
import { tabelaLeitura } from "@/lib/procedures-lista";

const VARS_CONTATO: VariavelDef[] = [
  { chave: "nome", descricao: "Nome do contato" },
  { chave: "telefone", descricao: "Telefone do contato" },
  { chave: "email", descricao: "E-mail do contato" },
  { chave: "protocolo", descricao: "Protocolo do atendimento" },
  { chave: "ultima_mensagem", descricao: "Última mensagem do cliente" },
];
const DuplicarCtx = createContext<(id: string) => void>(() => {});
const VarsCtx = createContext<{ vars: VariavelDef[]; empresaId: string | null }>({ vars: VARS_CONTATO, empresaId: null });

/** Variáveis que os blocos do fluxo criam (perguntas, HTTP, JavaScript). */
function variaveisDoFluxo(nos: FluxoNode[]): VariavelDef[] {
  const out = [...VARS_CONTATO];
  for (const n of nos) {
    const v = String(n.data["variavel"] ?? "").trim();
    const t = n.data.tipo;
    if (t === "http") {
      const b = v || "resposta";
      out.push({ chave: b, descricao: "Resposta da API (use .campo)" }, { chave: `${b}_status`, descricao: "Status HTTP" }, { chave: `${b}_erro`, descricao: "Erro da chamada (vazio quando deu certo)" }, { chave: `${b}_tentativas`, descricao: "Quantas vezes a API foi chamada" });
    } else if (t === "cnpj") {
      const p = String(n.data["prefixo"] || "empresa");
      for (const c of CAMPOS_CNPJ) out.push({ chave: `${p}_${c}`, descricao: `CNPJ consultado: ${c.replace("_", " ")}` });
      out.push({ chave: `${p}_erro`, descricao: "Motivo quando não encontrou" });
    } else if (v) out.push({ chave: v, descricao: `Criada no bloco ${nomeTipo(t)}` });
  }
  const m = new Map(out.map((x) => [x.chave, x]));
  return [...m.values()];
}

/** Campo com autocomplete `{{` usando as variáveis do fluxo aberto. */
function CampoFluxo({ value, onChange, linha, rows, mono, className }: { value: string; onChange: (v: string) => void; linha?: boolean; rows?: number; mono?: boolean; className?: string }) {
  const { vars, empresaId } = useContext(VarsCtx);
  return <CampoVariaveis className={className ?? ""} value={value} onChange={onChange} variaveis={vars} empresaId={empresaId ?? undefined} linha={!!linha} rows={rows ?? 4} campoClassName={mono ? "font-mono text-xs" : ""} />;
}

export const Route = createFileRoute("/_authenticated/fluxos")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Fluxos de Atendimento — ConectCon HUB" },
      { name: "description", content: "Monte chatbots e fluxos de atendimento visualmente, integrados ao Kanban." },
      { property: "og:title", content: "Fluxos de Atendimento — ConectCon HUB" },
      { property: "og:description", content: "Monte chatbots e fluxos de atendimento visualmente, integrados ao Kanban." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <ReactFlowProvider>
      <FluxosPage />
    </ReactFlowProvider>
  ),
});

const ICONES: Record<TipoNo, typeof Zap> = {
  gatilho: Zap, mensagem: MessageSquare, menu: ListOrdered, pergunta: MessageCircleQuestion,
  condicao: GitBranch, switch: Split, horario: Clock, atraso: Hourglass, kanban: KanbanSquare, atribuir: UserPlus,
  campo: PenLine, ia: Bot, transbordo: PhoneForwarded, encerrar: CircleStop, subfluxo: Workflow, http: Globe, codigo: Code2, cnpj: Building2,
};
const COR_CATEGORIA: Record<CategoriaNo, string> = {
  Gatilhos: "bg-warning text-warning-foreground",
  Mensagens: "bg-primary text-primary-foreground",
  "Lógica": "bg-stage-violet text-primary-foreground",
  "Kanban / CRM": "bg-stage-cyan text-primary-foreground",
  "Integrações": "bg-stage-pink text-primary-foreground",
  IA: "bg-stage-pink text-primary-foreground",
  Fim: "bg-destructive text-destructive-foreground",
};

type NoData = DadosNo & { tipo: TipoNo; resumo?: string };
type FluxoNode = Node<NoData>;
const ehNota = (n: { data?: { tipo?: unknown } }) => n.data?.tipo === "nota";

function BlocoNo({ id, data, selected }: NodeProps<FluxoNode>) {
  const { deleteElements } = useReactFlow();
  const duplicar = useContext(DuplicarCtx);
  const cat = CATALOGO.find((c) => c.tipo === data.tipo)!.categoria;
  const Icone = ICONES[data.tipo];
  const saidas = saidasDoNo(data.tipo, data);
  return (
    <div className={cn("group w-60 rounded-lg border bg-card text-card-foreground shadow-sm", selected && "ring-2 ring-primary")}>
      {temEntrada(data.tipo) && <Handle type="target" position={Position.Left} className="!size-3 !bg-muted-foreground" />}
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <span className={cn("flex size-6 shrink-0 items-center justify-center rounded", COR_CATEGORIA[cat])}>
          <Icone className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{data.titulo || nomeTipo(data.tipo)}</span>
        {data.tipo !== "gatilho" && (
          <button
            type="button"
            aria-label="Duplicar bloco"
            title="Duplicar bloco"
            className="nodrag flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            onClick={(e) => { e.stopPropagation(); duplicar(id); }}
          >
            <Copy className="size-3.5" />
          </button>
        )}
        {data.tipo !== "gatilho" && (
          <button
            type="button"
            aria-label="Excluir bloco"
            title="Excluir bloco"
            className="nodrag flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-destructive hover:text-destructive-foreground"
            onClick={(e) => { e.stopPropagation(); void deleteElements({ nodes: [{ id }] }); }}
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
      {data["erroTeste"] ? <p className="border-b bg-destructive/10 px-3 py-1.5 text-xs font-medium text-destructive">⚠ {String(data["erroTeste"])}</p> : null}
      {data.resumo ? <p className="line-clamp-3 whitespace-pre-line px-3 py-2 text-xs text-muted-foreground">{data.resumo}</p> : null}
      {saidas.length === 1 && saidas[0]!.rotulo === "" ? (
        <Handle type="source" position={Position.Right} id={saidas[0]!.id} className="!size-3 !bg-primary" />
      ) : (
        <div className="space-y-1 pb-2">
          {saidas.map((s) => (
            <div key={s.id} className="relative pr-4 text-right text-[11px] text-muted-foreground">
              <span className="truncate">{s.rotulo}</span>
              <Handle type="source" position={Position.Right} id={s.id} className="!size-3 !bg-primary" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function LigacaoEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, markerEnd }: EdgeProps) {
  const { deleteElements } = useReactFlow();
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        {...(markerEnd ? { markerEnd } : {})}
        interactionWidth={24}
        style={selected
          ? { stroke: "var(--primary)", strokeWidth: 3, strokeDasharray: "6 4", animation: "dashdraw 0.6s linear infinite" }
          : { strokeWidth: 2 }}
      />
      {selected && (
        <EdgeLabelRenderer>
          <button
            type="button"
            aria-label="Excluir ligação"
            title="Excluir ligação (Del)"
            className="nodrag nopan absolute flex size-5 items-center justify-center rounded-full border bg-destructive text-destructive-foreground shadow"
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)`, pointerEvents: "all" }}
            onClick={() => void deleteElements({ edges: [{ id }] })}
          >
            <X className="size-3" />
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
/** Cores das anotações (sticks): tokens do tema, nunca cores fixas. */
const CORES_NOTA: Record<string, { fundo: string; borda: string; rotulo: string }> = {
  amarelo: { fundo: "bg-warning/25", borda: "border-warning", rotulo: "Amarelo" },
  verde: { fundo: "bg-success/20", borda: "border-success", rotulo: "Verde" },
  azul: { fundo: "bg-stage-cyan/20", borda: "border-stage-cyan", rotulo: "Azul" },
  roxo: { fundo: "bg-stage-violet/20", borda: "border-stage-violet", rotulo: "Roxo" },
  rosa: { fundo: "bg-stage-pink/20", borda: "border-stage-pink", rotulo: "Rosa" },
  vermelho: { fundo: "bg-destructive/15", borda: "border-destructive", rotulo: "Vermelho" },
};

/** Anotação livre no quadro: não participa da execução do fluxo. */
function NotaNo({ id, data, selected }: NodeProps<FluxoNode>) {
  const { setNodes, deleteElements } = useReactFlow();
  const cor = CORES_NOTA[String(data["cor"] ?? "amarelo")] ?? CORES_NOTA["amarelo"]!;
  const patch = (p: Record<string, unknown>) => setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...p } } : n)));
  return (
    <>
      <NodeResizer isVisible={!!selected} minWidth={160} minHeight={100} lineClassName="!border-primary" handleClassName="!size-2.5 !bg-primary" />
      <div className={cn("flex h-full w-full flex-col rounded-lg border-2 shadow-sm", cor.fundo, cor.borda)}>
        <div className="flex items-center gap-1 px-2 pt-1.5">
          <input
            className="nodrag min-w-0 flex-1 bg-transparent text-sm font-semibold text-foreground outline-none placeholder:text-muted-foreground"
            value={String(data.titulo ?? "")} placeholder="Título da anotação"
            onChange={(e) => patch({ titulo: e.target.value })} aria-label="Título da anotação"
          />
          {selected && Object.entries(CORES_NOTA).map(([k, c]) => (
            <button key={k} type="button" title={c.rotulo} aria-label={`Cor ${c.rotulo}`}
              className={cn("nodrag size-3.5 shrink-0 rounded-full border-2", c.borda, c.fundo, data["cor"] === k && "ring-2 ring-foreground/40")}
              onClick={() => patch({ cor: k })} />
          ))}
          <button type="button" aria-label="Excluir anotação" title="Excluir anotação"
            className="nodrag flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-destructive hover:text-destructive-foreground"
            onClick={() => void deleteElements({ nodes: [{ id }] })}>
            <X className="size-3.5" />
          </button>
        </div>
        <textarea
          className="nodrag nowheel min-h-0 flex-1 resize-none bg-transparent px-2 pb-2 pt-1 text-xs text-foreground outline-none placeholder:text-muted-foreground"
          value={String(data["texto"] ?? "")} placeholder="Escreva aqui…"
          onChange={(e) => patch({ texto: e.target.value })} aria-label="Texto da anotação"
        />
      </div>
    </>
  );
}

const nodeTypes = { bloco: BlocoNo, nota: NotaNo };
const edgeTypes = { ligacao: LigacaoEdge };

function useRows(table: string) {
  return useQuery({
    queryKey: ["table", table],
    queryFn: async (): Promise<Row[]> => {
      const { data, error } = await tabelaLeitura(table);
      if (error) throw error;
      return (data ?? []) as Row[];
    },
  });
}

function FluxosPage() {
  const qc = useQueryClient();
  const { empresa } = useAuth();
  const empresaId = empresa ? String(empresa["id"]) : null;
  const { screenToFlowPosition, fitView } = useReactFlow();
  const modelosQ = useModelosHttp(empresaId);

  // Dentro da ficha da empresa, o desenho ocupa exatamente o espaço livre da ficha,
  // para o fluxo e os controles de zoom ficarem sempre à vista.
  const raizRef = useRef<HTMLDivElement>(null);
  const [altura, setAltura] = useState<number | null>(null);
  useEffect(() => {
    const el = raizRef.current;
    const ficha = el?.closest<HTMLElement>('[role="dialog"]');
    if (!el || !ficha) return;
    const medir = () => {
      const rodape = ficha.querySelector<HTMLElement>("[data-rodape-ficha]");
      const topo = el.getBoundingClientRect().top - ficha.getBoundingClientRect().top + ficha.scrollTop;
      const livre = ficha.clientHeight - topo - (rodape?.offsetHeight ?? 0) - 24;
      setAltura(Math.round(Math.max(livre, Math.min(520, window.innerHeight * 0.7))));
    };
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(ficha);
    window.addEventListener("resize", medir);
    return () => { ro.disconnect(); window.removeEventListener("resize", medir); };
  }, []);

  const fluxosQ = useQuery({
    queryKey: ["fluxos_atendimento", empresaId],
    queryFn: async (): Promise<Row[]> => {
      let q = tabelaLeitura("fluxos_atendimento").order("created_at");
      if (empresaId) q = q.eq("empresa_id", empresaId);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as Row[];
    },
  });
  const { data: quadros = [] } = useRows("kanban_nome");
  const { data: etapas = [] } = useRows("kanban_etapas");
  const { data: campos = [] } = useRows("empresas_camposperson");
  const { data: instanciasTodas = [] } = useRows("empresas_instancias");
  const instancias = instanciasTodas.filter((i) => !empresaId || String(i["empresa_id"] ?? "") === empresaId);

  const fluxos = fluxosQ.data ?? [];
  const [fluxoId, setFluxoId] = useState<string>("");
  const fluxo = fluxos.find((f) => String(f["id"]) === fluxoId);
  const [nome, setNome] = useState("");
  const [ativo, setAtivo] = useState(false);
  const [instanciaId, setInstanciaId] = useState<string>("todas");
  const [nodes, setNodes, onNodesChange] = useNodesState<FluxoNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selId, setSelId] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (!fluxoId && fluxos.length) setFluxoId(String(fluxos[0]!["id"]));
  }, [fluxos, fluxoId]);

  const nomesKanban = useCallback((d: DadosNo) => {
    const q = quadros.find((k) => String(k["id"]) === String(d["quadro_id"] ?? ""));
    const e = etapas.find((k) => String(k["id"]) === String(d["etapa_id"] ?? ""));
    return {
      quadro: q ? pick<string>(q, ["nome", "descricao", "titulo"]) : undefined,
      etapa: e ? pick<string>(e, ["descricao", "nome", "titulo"]) : undefined,
      fluxo: d["fluxo_id"] ? (fluxos.find((f) => String(f["id"]) === String(d["fluxo_id"]))?.["nome"] as string | undefined) : undefined,
    };
  }, [quadros, etapas, fluxos]);

  const comResumo = useCallback(
    (d: NoData): NoData => ({ ...d, resumo: resumoNo(d.tipo, d, nomesKanban(d)) }),
    [nomesKanban],
  );

  useEffect(() => {
    if (!fluxo) { setNodes([]); setEdges([]); return; }
    setNome(String(fluxo["nome"] ?? ""));
    setAtivo(Boolean(fluxo["ativo"]));
    setInstanciaId(fluxo["instancia_id"] ? String(fluxo["instancia_id"]) : "todas");
    const ns = ((fluxo["nos"] as FluxoNode[]) ?? []).map((n) => (ehNota(n)
      ? { ...n, type: "nota", zIndex: -1, style: { width: n.width ?? 260, height: n.height ?? 180 } }
      : { ...n, type: "bloco", data: comResumo(n.data) }));
    setNodes(ns);
    setEdges(((fluxo["conexoes"] as Edge[]) ?? []).map((e) => ({ ...e, type: "ligacao" })));
    setSelId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fluxoId, fluxo?.["updated_at"]]);

  // Ao abrir ou trocar de fluxo, enquadra o desenho inteiro na área visível.
  const alturaPronta = altura !== null;
  useEffect(() => {
    if (!fluxoId) return;
    const t = setTimeout(() => void fitView({ padding: 0.15, maxZoom: 1 }), 120);
    return () => clearTimeout(t);
  }, [fluxoId, alturaPronta, fitView]);

  const onConnect = useCallback(
    (c: Connection) => setEdges((es) => addEdge({ ...c, type: "ligacao" }, es.filter((e) => !(e.source === c.source && e.sourceHandle === c.sourceHandle)))),
    [setEdges],
  );

  const novoFluxo = async () => {
    const inicio: FluxoNode = { id: "inicio", type: "bloco", position: { x: 80, y: 160 }, data: { tipo: "gatilho", ...dadosPadrao("gatilho") } };
    const { data, error } = await supabase.from("fluxos_atendimento")
      .insert({ nome: `Novo fluxo ${fluxos.length + 1}`, empresa_id: empresaId, nos: [inicio], conexoes: [] })
      .select("id").single();
    if (error) { toast.error("Não foi possível criar o fluxo", { description: error.message }); return; }
    await qc.invalidateQueries({ queryKey: ["fluxos_atendimento"] });
    setFluxoId(String((data as Row)["id"]));
  };

  const salvar = async () => {
    if (!fluxo) return;
    setSalvando(true);
    const nos = nodes.map((n) => {
      const { resumo: _r, ...d } = n.data;
      if (ehNota(n)) return { id: n.id, position: n.position, data: d, width: n.measured?.width ?? n.width ?? 260, height: n.measured?.height ?? n.height ?? 180 };
      return { id: n.id, position: n.position, data: d };
    });
    const conexoes = edges.map(({ id, source, target, sourceHandle, targetHandle }) => ({ id, source, target, sourceHandle, targetHandle }));
    const gat = nodes.find((n) => n.data.tipo === "gatilho")?.data;
    const { error } = await supabase.from("fluxos_atendimento").update({
      nome, ativo, nos, conexoes,
      instancia_id: instanciaId === "todas" ? null : instanciaId,
      gatilho: gat?.["gatilho"] ?? "mensagem_recebida",
      palavras_chave: gat?.["palavras"] ?? null,
      updated_at: new Date().toISOString(),
    }).eq("id", fluxo["id"] as string);
    setSalvando(false);
    if (error) { toast.error("Erro ao salvar", { description: error.message }); return; }
    toast.success("Fluxo salvo");
    qc.invalidateQueries({ queryKey: ["fluxos_atendimento"] });
  };

  const excluirFluxo = async () => {
    if (!fluxo || !await confirmar(`Excluir o fluxo "${nome}"?`)) return;
    const { error } = await supabase.from("fluxos_atendimento").delete().eq("id", fluxo["id"] as string);
    if (error) { toast.error("Erro ao excluir", { description: error.message }); return; }
    setFluxoId("");
    qc.invalidateQueries({ queryKey: ["fluxos_atendimento"] });
  };

  const adicionar = (tipo: TipoNo, pos?: { x: number; y: number }) => {
    if (!fluxo) { toast.info("Crie ou selecione um fluxo primeiro"); return; }
    const id = `${tipo}-${Date.now().toString(36)}`;
    const position = pos ?? screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    // Bloco de requisição nasce com o modelo padrão da empresa, quando há um.
    const modelo = tipo === "http" ? dadosModeloPadrao(modelosQ.data ?? []) : null;
    setNodes((ns) => [...ns, { id, type: "bloco", position, data: comResumo({ tipo, ...dadosPadrao(tipo), ...(modelo ?? {}) }) }]);
    setSelId(id);
  };

  const adicionarNota = () => {
    if (!fluxo) { toast.info("Crie ou selecione um fluxo primeiro"); return; }
    const id = `nota-${Date.now().toString(36)}`;
    const position = screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), { id, type: "nota", position, zIndex: -1, selected: true, style: { width: 260, height: 180 }, data: { tipo: "nota" as TipoNo, cor: "amarelo", titulo: "", texto: "" } }]);
  };
  const [modoSelecao, setModoSelecao] = useState(false);

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const tipo = e.dataTransfer.getData("application/fluxo-no") as TipoNo;
    if (tipo) adicionar(tipo, screenToFlowPosition({ x: e.clientX, y: e.clientY }));
  };

  const sel = nodes.find((n) => n.id === selId && !ehNota(n));
  const atualizarSel = (patch: DadosNo) => {
    setNodes((ns) => ns.map((n) => (n.id === selId ? { ...n, data: comResumo({ ...n.data, ...patch } as NoData) } : n)));
    // "Seguir mesmo se falhar" deixa o bloco com uma saída só: a ligação da saída Falha deixa de existir.
    if (patch["sempre_seguir"] === true) setEdges((es) => es.filter((e) => !(e.source === selId && e.sourceHandle === "falha")));
  };
  const duplicarNo = useCallback((id: string) => {
    const novoId = `copia-${Date.now().toString(36)}`;
    setNodes((ns) => {
      const o = ns.find((n) => n.id === id);
      if (!o || o.data.tipo === "gatilho") return ns;
      const data = JSON.parse(JSON.stringify(o.data)) as NoData;
      if (data.titulo) data.titulo = `${String(data.titulo)} (cópia)`;
      return [...ns.map((n) => ({ ...n, selected: false })), { id: novoId, type: "bloco", position: { x: o.position.x + 40, y: o.position.y + 60 }, data, selected: true }];
    });
    toast.success("Bloco duplicado");
  }, [setNodes]);
  const duplicarSelecionados = useCallback(() => {
    const marcados = nodes.filter((n) => n.selected && n.data.tipo !== "gatilho");
    if (!marcados.length) { toast.info("Marque um ou mais blocos para duplicar"); return; }
    const base = Date.now().toString(36);
    const mapa = new Map<string, string>();
    marcados.forEach((n, i) => mapa.set(n.id, `copia-${base}-${i}`));
    const novos = marcados.map((o) => {
      const data = JSON.parse(JSON.stringify(o.data)) as NoData;
      const { measured: _m, ...resto } = o;
      return { ...resto, id: mapa.get(o.id)!, position: { x: o.position.x + 50, y: o.position.y + 50 }, data, selected: true } as FluxoNode;
    });
    const novasLig = edges
      .filter((e) => mapa.has(e.source) && mapa.has(e.target))
      .map((e, i) => ({ ...e, id: `lig-${base}-${i}`, source: mapa.get(e.source)!, target: mapa.get(e.target)!, selected: false }));
    setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), ...novos]);
    if (novasLig.length) setEdges((es) => [...es, ...novasLig]);
    setSelId(null);
    toast.success(novos.length === 1 ? "Bloco duplicado" : `${novos.length} blocos duplicados`);
  }, [nodes, edges, setNodes, setEdges]);
  const extrairSelecionados = useCallback(async () => {
    if (!fluxo) return;
    const marcados = nodes.filter((n) => n.selected && n.data.tipo !== "gatilho" && !ehNota(n));
    if (!marcados.length) { toast.info("Marque um ou mais blocos para extrair"); return; }
    const ids = new Set(marcados.map((n) => n.id));
    const entrando = edges.filter((e) => !ids.has(e.source) && ids.has(e.target));
    const saindo = edges.filter((e) => ids.has(e.source) && !ids.has(e.target));
    const topo = [...marcados].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)[0]!;
    const entradaId = entrando[0]?.target ?? topo.id;
    const entrada = marcados.find((n) => n.id === entradaId) ?? topo;
    const nomeNovo = await perguntar({ title: "Nome do novo fluxo", defaultValue: `${nome} — parte`, required: true });
    if (!nomeNovo || !String(nomeNovo).trim()) return;
    if (saindo.length && !await confirmar(`${saindo.length} ligação(ões) dos blocos marcados apontam para blocos que ficam neste fluxo e serão removidas, pois o novo fluxo continua a conversa por conta própria. Continuar?`)) return;
    const minX = Math.min(...marcados.map((n) => n.position.x));
    const minY = Math.min(...marcados.map((n) => n.position.y));
    const inicio = { id: "inicio", position: { x: 80, y: 160 }, data: { tipo: "gatilho", ...dadosPadrao("gatilho") } };
    const nosNovos = marcados.map((n) => {
      const { resumo: _r, ...d } = n.data;
      return { id: n.id, position: { x: n.position.x - minX + 400, y: n.position.y - minY + 160 }, data: d };
    });
    const ligNovas = [
      { id: `lig-inicio-${entrada.id}`, source: "inicio", target: entrada.id, sourceHandle: "saida", targetHandle: null },
      ...edges.filter((e) => ids.has(e.source) && ids.has(e.target))
        .map(({ id, source, target, sourceHandle, targetHandle }) => ({ id, source, target, sourceHandle, targetHandle })),
    ];
    const { data, error } = await supabase.from("fluxos_atendimento")
      .insert({ nome: String(nomeNovo).trim(), empresa_id: empresaId, nos: [inicio, ...nosNovos], conexoes: ligNovas, ativo: false })
      .select("id").single();
    if (error) { toast.error("Não foi possível criar o fluxo", { description: error.message }); return; }
    const novoId = String((data as Row)["id"]);
    const subId = `subfluxo-${Date.now().toString(36)}`;
    const subData = comResumo({ tipo: "subfluxo", ...dadosPadrao("subfluxo"), titulo: `Ir para ${String(nomeNovo).trim()}`, fluxo_id: novoId } as NoData);
    setNodes((ns) => [
      ...ns.filter((n) => !ids.has(n.id)).map((n) => ({ ...n, selected: false })),
      { id: subId, type: "bloco", position: entrada.position, data: subData, selected: true },
    ]);
    setEdges((es) => [
      ...es.filter((e) => !ids.has(e.source) && !ids.has(e.target)),
      ...entrando.map((e) => ({ ...e, id: `${e.id}-sub`, target: subId, targetHandle: null })),
    ]);
    setSelId(null);
    await qc.invalidateQueries({ queryKey: ["fluxos_atendimento"] });
    toast.success(`Fluxo "${String(nomeNovo).trim()}" criado e ligado`, {
      description: "Clique em Salvar para gravar este fluxo. O novo fluxo foi criado inativo (ele é chamado por este).",
    });
  }, [fluxo, nodes, edges, nome, empresaId, comResumo, setNodes, setEdges, qc]);
  const qtdMarcados = nodes.filter((n) => n.selected && n.data.tipo !== "gatilho").length;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "d") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      duplicarSelecionados();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [duplicarSelecionados]);
  const removerSel = () => {
    if (!sel || sel.data.tipo === "gatilho") return;
    setNodes((ns) => ns.filter((n) => n.id !== selId));
    setEdges((es) => es.filter((e) => e.source !== selId && e.target !== selId));
    setSelId(null);
  };

  const categorias = useMemo(() => Array.from(new Set(CATALOGO.map((c) => c.categoria))), []);
  const [testando, setTestando] = useState(false);
  const [painelAberto, setPainelAberto] = useState(true);
  const [buscaBloco, setBuscaBloco] = useState("");
  const normBusca = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const blocosFiltrados = useMemo(() => {
    const q = normBusca(buscaBloco.trim());
    return CATALOGO.filter((c) => c.tipo !== "gatilho" && (!q || normBusca(`${c.nome} ${c.descricao} ${c.categoria}`).includes(q)));
  }, [buscaBloco]);
  const [trilhaTeste, setTrilhaTeste] = useState<{ visitados: string[]; atual: string | null; erro?: { id: string; msg: string } | null }>({ visitados: [], atual: null });
  const [entradasTeste, setEntradasTeste] = useState<Record<string, Record<string, string>>>({});
  const nosVisiveis = useMemo(() => {
    if (!trilhaTeste.visitados.length && !trilhaTeste.atual && !trilhaTeste.erro) return nodes;
    const vis = new Set(trilhaTeste.visitados);
    return nodes.map((n) => ({
      ...n,
      ...(n.id === trilhaTeste.erro?.id ? { data: { ...n.data, erroTeste: trilhaTeste.erro.msg } } : {}),
      className: n.id === trilhaTeste.erro?.id ? "rounded-lg ring-4 ring-destructive animate-pulse" : n.id === trilhaTeste.atual ? "rounded-lg ring-4 ring-warning animate-pulse" : vis.has(n.id) ? "rounded-lg ring-2 ring-success" : "opacity-60",
    }));
  }, [nodes, trilhaTeste]);

  return (
    <div ref={raizRef} style={altura ? { height: altura, minHeight: 0 } : undefined} className="flex h-[calc(100dvh-8rem)] min-h-[520px] flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Workflow aria-hidden className="size-5 text-primary max-sm:hidden" />
        <Select value={fluxoId} onValueChange={setFluxoId}>
          <SelectTrigger className="w-56 max-sm:h-10 max-sm:min-w-0 max-sm:flex-1" aria-label="Fluxo"><SelectValue placeholder="Selecione um fluxo" /></SelectTrigger>
          <SelectContent>
            {fluxos.map((f) => <SelectItem key={String(f["id"])} value={String(f["id"])}>{String(f["nome"])}</SelectItem>)}
          </SelectContent>
        </Select>
        <Button variant="outline" size="sm" className="max-sm:size-10 max-sm:shrink-0 max-sm:p-0" aria-label="Novo fluxo" onClick={novoFluxo}><Plus className="size-4" aria-hidden="true" /> <span className="max-sm:sr-only">Novo fluxo</span></Button>
        {fluxo && (
          <>
            {/* Celular: nome, instância, ativo e exclusão ficam em "Ajustes", para o desenho do fluxo ganhar a tela. */}
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" className="relative size-10 shrink-0 p-0 sm:hidden" aria-label={`Ajustes do fluxo (${ativo ? "ativo" : "inativo"})`}>
                  <SlidersHorizontal className="size-4" aria-hidden="true" />
                  <span aria-hidden className={cn("absolute right-1.5 top-1.5 size-2 rounded-full", ativo ? "bg-success" : "bg-muted-foreground")} />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-[min(20rem,calc(100vw-2rem))] space-y-3 sm:hidden">
                <div className="space-y-1">
                  <Label htmlFor="fluxo-nome-cel">Nome do fluxo</Label>
                  <Input id="fluxo-nome-cel" value={nome} onChange={(e) => setNome(e.target.value)} className="h-10" />
                </div>
                <div className="space-y-1">
                  <Label>Instância</Label>
                  <Select value={instanciaId} onValueChange={setInstanciaId}>
                    <SelectTrigger className="h-10 w-full" aria-label="Instância do fluxo"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="todas">Todas as instâncias (geral)</SelectItem>
                      {instancias.map((i) => (
                        <SelectItem key={String(i["id"])} value={String(i["id"])}>{pick<string>(i, ["nome", "descricao", "telefone"]) ?? "Instância"}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <label className="flex min-h-11 items-center justify-between gap-2 text-sm">Fluxo ativo <Switch checked={ativo} onCheckedChange={setAtivo} /></label>
                <p className="text-xs text-muted-foreground">As mudanças valem depois de tocar em Salvar.</p>
                <Button variant="outline" className="min-h-10 w-full text-destructive" onClick={excluirFluxo}><Trash2 className="size-4" aria-hidden="true" /> Excluir fluxo</Button>
              </PopoverContent>
            </Popover>
            <div className="contents max-sm:hidden">
              <Input value={nome} onChange={(e) => setNome(e.target.value)} className="h-9 w-56" aria-label="Nome do fluxo" />
              <Select value={instanciaId} onValueChange={setInstanciaId}>
                <SelectTrigger className="h-9 w-56" aria-label="Instância do fluxo"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="todas">Todas as instâncias (geral)</SelectItem>
                  {instancias.map((i) => (
                    <SelectItem key={String(i["id"])} value={String(i["id"])}>{pick<string>(i, ["nome", "descricao", "telefone"]) ?? "Instância"}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <label className="flex items-center gap-2 text-sm"><Switch checked={ativo} onCheckedChange={setAtivo} /> Ativo</label>
            </div>
            <div className="ml-auto flex gap-2 max-sm:ml-0 max-sm:w-full">
              <Button variant="outline" size="sm" className="max-sm:h-10 max-sm:flex-1" onClick={() => setTestando(true)}><FlaskConical className="size-4" /> Testar fluxo</Button>
              <Button variant="ghost" size="sm" className="max-sm:hidden" aria-label="Excluir fluxo" onClick={excluirFluxo}><Trash2 className="size-4" /></Button>
              <Button size="sm" className="max-sm:h-10 max-sm:flex-1" onClick={salvar} disabled={salvando}><Save className="size-4" /> {salvando ? "Salvando…" : "Salvar"}</Button>
            </div>
          </>
        )}
      </div>
      {fluxosQ.error ? (
        <div className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
          Não foi possível carregar os fluxos. Execute o script <b>atendeai-fluxos-atendimento.sql</b> no banco e recarregue.
        </div>
      ) : (
        <div data-arrastar-toque className="flex min-h-0 flex-1 gap-3">
          {!painelAberto ? (
            <aside className="hidden shrink-0 md:block">
              <Button variant="outline" size="icon" title="Abrir painel de blocos" aria-label="Abrir painel de blocos" onClick={() => setPainelAberto(true)}>
                <PanelLeftOpen className="size-4" />
              </Button>
            </aside>
          ) : (
          <aside className="hidden w-56 shrink-0 space-y-3 overflow-y-auto rounded-lg border bg-card p-2 md:block">
            <div className="flex items-center gap-1">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input value={buscaBloco} onChange={(e) => setBuscaBloco(e.target.value)} placeholder="Buscar bloco…" className="h-8 pl-7 text-sm" />
              </div>
              <Button variant="ghost" size="icon" className="size-8 shrink-0" title="Recolher painel" aria-label="Recolher painel" onClick={() => setPainelAberto(false)}>
                <PanelLeftClose className="size-4" />
              </Button>
            </div>
            {blocosFiltrados.length === 0 && <p className="px-1 text-xs text-muted-foreground">Nenhum bloco encontrado.</p>}
            {categorias.filter((cat) => blocosFiltrados.some((c) => c.categoria === cat)).map((cat) => (
              <div key={cat}>
                <p className="px-1 pb-1 text-[11px] font-semibold uppercase text-muted-foreground">{cat}</p>
                {blocosFiltrados.filter((c) => c.categoria === cat).map((c) => {
                  const Icone = ICONES[c.tipo];
                  return (
                    <button
                      key={c.tipo} type="button" draggable
                      onDragStart={(e) => e.dataTransfer.setData("application/fluxo-no", c.tipo)}
                      onClick={() => adicionar(c.tipo)}
                      className="flex w-full items-start gap-2 rounded-md p-1.5 text-left hover:bg-accent"
                    >
                      <span className={cn("mt-0.5 flex size-6 shrink-0 items-center justify-center rounded", COR_CATEGORIA[c.categoria])}><Icone className="size-3.5" /></span>
                      <span className="min-w-0">
                        <span className="block text-sm">{c.nome}</span>
                        <span className="block text-[11px] leading-tight text-muted-foreground">{c.descricao}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </aside>
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-lg border bg-muted/30" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
            {fluxo ? (
              <DuplicarCtx.Provider value={duplicarNo}>
              <ReactFlow
                nodes={nosVisiveis} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
                defaultEdgeOptions={{ type: "ligacao" }}
                onBeforeDelete={async ({ nodes: ns, edges: es }) => ({ nodes: ns.filter((n) => (n.data as NoData).tipo !== "gatilho"), edges: es })}
                onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect}
                onNodeClick={(e, n) => { if (ehNota(n) || e.shiftKey || e.ctrlKey || e.metaKey) return; setSelId(n.id); }} onPaneClick={() => setSelId(null)}
                selectionOnDrag={modoSelecao} panOnDrag={modoSelecao ? [1, 2] : true} selectionMode={SelectionMode.Partial}
                multiSelectionKeyCode={["Shift", "Control", "Meta"]}
                fitView deleteKeyCode={["Delete", "Backspace"]} proOptions={{ hideAttribution: true }}
              >
                <Background gap={18} />
                <Controls className="overflow-hidden rounded-md border border-border !shadow-sm [&_button]:!border-border [&_button]:!bg-card [&_button]:!text-foreground [&_button:hover]:!bg-muted [&_button_svg]:!fill-current" />
                <MiniMap pannable zoomable className="!bg-card max-sm:!hidden" />
                <Panel position="top-right" className="flex max-w-[calc(100%-1.5rem)] flex-wrap justify-end gap-1 rounded-lg border bg-card p-1 shadow-sm">
                  <Button size="sm" variant={modoSelecao ? "ghost" : "secondary"} onClick={() => setModoSelecao(false)} title="Arrastar o quadro" aria-pressed={!modoSelecao}><Hand className="size-4" /> Mover</Button>
                  <Button size="sm" variant={modoSelecao ? "secondary" : "ghost"} onClick={() => setModoSelecao(true)} title="Arraste para marcar vários blocos (ou segure Shift)" aria-pressed={modoSelecao}><BoxSelect className="size-4" /> Selecionar</Button>
                  <Button size="sm" variant="ghost" onClick={adicionarNota} title="Adicionar anotação colorida"><StickyNote className="size-4" /> Anotação</Button>
                  {qtdMarcados > 0 && <Button size="sm" onClick={duplicarSelecionados} title="Duplicar os blocos marcados (Ctrl+D)"><Copy className="size-4" /> Duplicar ({qtdMarcados})</Button>}
                  {qtdMarcados > 0 && <Button size="sm" variant="outline" onClick={() => void extrairSelecionados()} title="Mover os blocos marcados para um novo fluxo ligado a este"><Workflow className="size-4" /> Extrair para novo fluxo ({qtdMarcados})</Button>}
                </Panel>
              </ReactFlow>
              </DuplicarCtx.Provider>
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
                <Workflow className="size-10" />
                Crie seu primeiro fluxo para começar a montar o atendimento automático.
                <Button size="sm" onClick={novoFluxo}><Plus className="size-4" /> Novo fluxo</Button>
              </div>
            )}
          </div>
          <SimuladorFluxo
        open={testando} onOpenChange={setTestando} onSelecionar={setSelId}
        nos={nodes as unknown as import("@/lib/fluxos-motor").NoFluxo[]}
        conexoes={edges.map((e) => ({ source: e.source, target: e.target, sourceHandle: e.sourceHandle ?? null }))}
        onTrilha={(visitados, atual, extra) => { setTrilhaTeste({ visitados, atual, erro: extra?.erro ?? null }); if (extra?.entradas) setEntradasTeste(extra.entradas); }}
      />
          </div>
        </div>
      )}

      <Dialog open={!!sel} onOpenChange={(o) => !o && setSelId(null)}>
        <DialogContent onInteractOutside={(e) => e.preventDefault()} className="flex h-[100dvh] max-h-[100dvh] w-full max-w-none flex-col gap-0 overflow-hidden p-0 sm:h-[90dvh] sm:max-h-[90dvh] sm:w-[95vw] sm:max-w-[1400px]" data-no-guard>
          {sel && (
            <>
              <DialogHeader className="shrink-0 border-b p-4 pr-12 text-left">
                <DialogTitle>{nomeTipo(sel.data.tipo)}</DialogTitle>
                <DialogDescription>{CATALOGO.find((c) => c.tipo === sel.data.tipo)?.descricao}</DialogDescription>
              </DialogHeader>
              <div role="region" aria-label="Conteúdo do bloco" tabIndex={0} className={cn("grid auto-rows-max min-h-0 flex-1 gap-4 overflow-y-auto overscroll-contain p-4 focus-visible:outline-2 focus-visible:outline-ring lg:auto-rows-fr lg:overflow-hidden", sel.data.tipo === "http" ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.2fr)]" : sel.data.tipo === "gatilho" ? "grid-cols-1" : "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]")}>
                {sel.data.tipo !== "gatilho" && <div className="min-h-0 min-w-0 lg:overflow-y-auto lg:overscroll-contain"><PainelEntrada vars={entradasTeste[sel.id]} /></div>}
                <div role="region" aria-label="Configuração do bloco" tabIndex={0} className="min-h-0 min-w-0 space-y-4 focus-visible:outline-2 focus-visible:outline-ring lg:overflow-y-auto lg:overscroll-contain lg:pr-2">
                  <Campo label="Título do bloco">
                    <Input value={String(sel.data.titulo ?? "")} placeholder={nomeTipo(sel.data.tipo)} onChange={(e) => atualizarSel({ titulo: e.target.value })} />
                  </Campo>
                  <VarsCtx.Provider value={{ vars: variaveisDoFluxo(nodes as FluxoNode[]), empresaId }}><Propriedades no={sel} atualizar={atualizarSel} quadros={quadros} etapas={etapas} campos={campos} fluxos={fluxos.filter((f) => String(f["id"]) !== fluxoId)} /></VarsCtx.Provider>
                </div>
                {sel.data.tipo === "http" && <div className="min-h-0 min-w-0 lg:overflow-y-auto lg:overscroll-contain"><TesteHttp d={sel.data as Record<string, unknown>} variavel={String(sel.data["variavel"] || "resposta")} /></div>}
              </div>
              <DialogFooter className="shrink-0 gap-2 border-t bg-background p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:justify-between sm:space-x-0">
                <div className="flex flex-wrap gap-1">
                  <Button variant="ghost" onClick={removerSel} disabled={sel.data.tipo === "gatilho"}><Trash2 className="size-4" /> Excluir bloco</Button>
                  <Button variant="ghost" onClick={() => duplicarNo(sel.id)} disabled={sel.data.tipo === "gatilho"}><Copy className="size-4" /> Duplicar</Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => { setSelId(null); setTestando(true); }}><Play className="size-4" /> Testar até aqui</Button>
                  <Button onClick={() => setSelId(null)}>Concluir</Button>
                </div>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Campo({ label, children, ajuda }: { label: string; children: React.ReactNode; ajuda?: string | undefined }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
      {ajuda && <p className="text-xs text-muted-foreground">{ajuda}</p>}
    </div>
  );
}

type AnexoEd = { url: string; tipo: "imagem" | "video" | "documento"; nome?: string };
const tipoDoArquivo = (f: File): AnexoEd["tipo"] => (f.type.startsWith("image/") ? "imagem" : f.type.startsWith("video/") ? "video" : "documento");

function PreviewAnexo({ a, remover }: { a: AnexoEd; remover: () => void }) {
  return (
    <div className="relative inline-block">
      {a.url.startsWith("http") && a.tipo === "imagem" ? <img src={a.url} alt="" className="h-28 rounded border object-cover" />
        : a.url.startsWith("http") && a.tipo === "video" ? <video src={a.url} className="h-28 rounded border" />
        : <div className="flex h-28 w-32 flex-col items-center justify-center gap-1 rounded border p-2 text-center text-xs text-muted-foreground"><FileText className="size-6" /><span className="line-clamp-2 break-all">{a.nome || a.url || "Arquivo"}</span></div>}
      <Button type="button" variant="destructive" size="icon" aria-label="Remover arquivo" className="absolute -right-2 -top-2 size-6 rounded-full" onClick={remover}>
        <X className="size-3.5" />
      </Button>
    </div>
  );
}

function MidiaMensagem({ d, atualizar }: { d: DadosNo; atualizar: (p: DadosNo) => void }) {
  const { empresaId } = useContext(VarsCtx);
  const [subindo, setSubindo] = useState(false);
  const tipo = String(d["midia_tipo"] || "nenhuma");
  const url = String(d["midia_url"] ?? "");
  const extras: AnexoEd[] = Array.isArray(d["anexos"]) ? (d["anexos"] as AnexoEd[]) : [];
  const enviar = async (file: File) => {
    const path = `${empresaId ?? "geral"}/fluxos/${Date.now()}-${file.name.replace(/[^\w.-]/g, "_")}`;
    const up = await supabase.storage.from("chat_media").upload(path, file, file.type ? { contentType: file.type } : undefined);
    if (up.error) { toast.error(`Não foi possível enviar ${file.name}: ${up.error.message}`); return null; }
    return { url: supabase.storage.from("chat_media").getPublicUrl(path).data.publicUrl, tipo: tipoDoArquivo(file), nome: file.name } as AnexoEd;
  };
  const subir = async (file: File) => {
    setSubindo(true);
    const a = await enviar(file);
    setSubindo(false);
    if (a) atualizar({ midia_url: a.url, midia_tipo: a.tipo, midia_nome: a.nome });
  };
  const subirVarios = async (files: File[]) => {
    setSubindo(true);
    const novos: AnexoEd[] = [];
    for (const f of files) { const a = await enviar(f); if (a) novos.push(a); }
    setSubindo(false);
    if (!novos.length) return;
    // Sem mídia principal, o primeiro arquivo assume esse lugar (vai com a legenda).
    if (tipo === "nenhuma" || !url) {
      const [p, ...r] = novos;
      atualizar({ midia_url: p!.url, midia_tipo: p!.tipo, midia_nome: p!.nome, anexos: [...extras, ...r] });
    } else atualizar({ anexos: [...extras, ...novos] });
  };
  const limparPrincipal = () => {
    const [p, ...r] = extras;
    atualizar(p ? { midia_url: p.url, midia_tipo: p.tipo, midia_nome: p.nome ?? "", anexos: r } : { midia_tipo: "", midia_url: "", midia_nome: "" });
  };
  return (
    <>
      <Campo label="Anexar mídia">
        <Select value={tipo} onValueChange={(v) => atualizar(v === "nenhuma" ? { midia_tipo: "", midia_url: "", midia_nome: "", anexos: [] } : { midia_tipo: v })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="nenhuma">Nenhuma (só texto)</SelectItem>
            <SelectItem value="documento">Documento / PDF</SelectItem>
            <SelectItem value="imagem">Imagem</SelectItem>
            <SelectItem value="video">Vídeo</SelectItem>
          </SelectContent>
        </Select>
      </Campo>
      {tipo !== "nenhuma" && (
        <Campo label="Arquivo principal (vai com a legenda)" ajuda="Envie o arquivo ou cole um endereço público. Aceita variáveis, ex.: {{foto}}. Vídeos até 16 MB.">
          <div className="flex gap-2">
            <CampoFluxo className="min-w-0 flex-1" linha mono value={url} onChange={(v) => atualizar({ midia_url: v })} />
            <Button type="button" variant="outline" size="icon" disabled={subindo} asChild>
              <label aria-label="Enviar arquivo" className="cursor-pointer">
                <Upload className="size-4" />
                <input type="file" className="hidden" accept={tipo === "imagem" ? "image/*" : tipo === "video" ? "video/*" : undefined}
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) void subir(f); e.target.value = ""; }} />
              </label>
            </Button>
            {url && <Button type="button" variant="outline" size="icon" aria-label="Remover arquivo" onClick={limparPrincipal}><X className="size-4" /></Button>}
          </div>
        </Campo>
      )}
      <Campo label="Mais arquivos" ajuda="Imagens, vídeos e PDFs extras são enviados em sequência, logo após a mensagem.">
        <Button type="button" variant="outline" size="sm" disabled={subindo} asChild>
          <label className="cursor-pointer"><Plus className="mr-1 size-4" /> Adicionar arquivos
            <input type="file" multiple className="hidden" onChange={(e) => { const fs = Array.from(e.target.files ?? []); if (fs.length) void subirVarios(fs); e.target.value = ""; }} />
          </label>
        </Button>
      </Campo>
      {subindo && <p className="text-xs text-muted-foreground">Enviando arquivo…</p>}
      {(url || extras.length > 0) && (
        <div className="flex flex-wrap gap-3 pt-1">
          {url && tipo !== "nenhuma" && <PreviewAnexo a={{ url, tipo: tipo as AnexoEd["tipo"], nome: String(d["midia_nome"] ?? "") }} remover={limparPrincipal} />}
          {extras.map((a, i) => <PreviewAnexo key={`${a.url}-${i}`} a={a} remover={() => atualizar({ anexos: extras.filter((_, j) => j !== i) })} />)}
        </div>
      )}
    </>
  );
}

/** Modelos de requisição da empresa do fluxo aberto. */
function ModelosDoBloco({ d, atualizar }: { d: DadosNo; atualizar: (p: DadosNo) => void }) {
  const { empresaId } = useContext(VarsCtx);
  return <ModelosHttp empresaId={empresaId} d={d} aplicar={atualizar} />;
}

function Propriedades({ no, atualizar, quadros, etapas, campos, fluxos }: {
  no: FluxoNode; atualizar: (p: DadosNo) => void; quadros: Row[]; etapas: Row[]; campos: Row[]; fluxos: Row[];
}) {
  const d = no.data;
  const s = (k: string) => String(d[k] ?? "");
  const texto = (label: string, k = "texto", ajuda?: string) => (
    <Campo label={label} ajuda={ajuda}><CampoFluxo value={s(k)} onChange={(v) => atualizar({ [k]: v })} /></Campo>
  );
  switch (d.tipo) {
    case "gatilho":
      return (
        <>
          <Campo label="Quando iniciar">
            <Select value={s("gatilho")} onValueChange={(v) => atualizar({ gatilho: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="mensagem_recebida">Qualquer mensagem recebida</SelectItem>
                <SelectItem value="palavra_chave">Palavra-chave</SelectItem>
                <SelectItem value="novo_contato">Novo contato</SelectItem>
              </SelectContent>
            </Select>
          </Campo>
          {d["gatilho"] === "palavra_chave" && (
            <Campo label="Palavras-chave" ajuda="Separe por vírgula"><Input value={s("palavras")} onChange={(e) => atualizar({ palavras: e.target.value })} /></Campo>
          )}
          <div className="mt-2 space-y-3 rounded-md border p-3">
            <p className="text-sm font-medium">Comandos do cliente (valem em qualquer etapa)</p>
            <p className="text-xs text-muted-foreground">
              Já ativos: #{COMANDOS_PADRAO.inicio.join(", #")} (volta ao início) · #{COMANDOS_PADRAO.atendente.join(", #")} (atendente) · #{COMANDOS_PADRAO.sair.join(", #")} (encerra).
            </p>
            <Campo label="Palavras extras para voltar ao início" ajuda="Opcional, separe por vírgula. Ex.: 0, home"><Input value={s("cmd_inicio")} onChange={(e) => atualizar({ cmd_inicio: e.target.value })} /></Campo>
            <Campo label="Palavras extras para falar com atendente" ajuda="Opcional. Ex.: 9, urgente"><Input value={s("cmd_atendente")} onChange={(e) => atualizar({ cmd_atendente: e.target.value })} /></Campo>
            <Campo label="Mensagem ao transferir"><Textarea rows={2} placeholder={MENSAGENS_PADRAO.atendente} value={s("msg_atendente")} onChange={(e) => atualizar({ msg_atendente: e.target.value })} /></Campo>
            <Campo label="Fila do atendente (quadro)" ajuda="Vazio: continua no quadro atual">
              <Select value={s("atendente_quadro_id")} onValueChange={(v) => atualizar({ atendente_quadro_id: v, atendente_etapa_id: "" })}>
                <SelectTrigger><SelectValue placeholder="Quadro atual" /></SelectTrigger>
                <SelectContent>
                  {quadros.map((q) => <SelectItem key={String(q["id"])} value={String(q["id"])}>{pick<string>(q, ["nome", "descricao", "titulo"])}</SelectItem>)}
                </SelectContent>
              </Select>
            </Campo>
            {s("atendente_quadro_id") && (
              <Campo label="Etapa da fila">
                <Select value={s("atendente_etapa_id")} onValueChange={(v) => atualizar({ atendente_etapa_id: v })}>
                  <SelectTrigger><SelectValue placeholder="Escolha a etapa" /></SelectTrigger>
                  <SelectContent>
                    {etapas.filter((e) => String(pick(e, ["kanban_nome_id", "kanban_id"]) ?? "") === s("atendente_quadro_id"))
                      .sort((a, b) => Number(a["ordem"] ?? 0) - Number(b["ordem"] ?? 0))
                      .map((e) => <SelectItem key={String(e["id"])} value={String(e["id"])}>{pick<string>(e, ["descricao", "nome", "titulo"])}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Campo>
            )}
            <Campo label="Palavras extras para encerrar" ajuda="Opcional"><Input value={s("cmd_sair")} onChange={(e) => atualizar({ cmd_sair: e.target.value })} /></Campo>
            <Campo label="Mensagem ao encerrar"><Textarea rows={2} placeholder={MENSAGENS_PADRAO.sair} value={s("msg_sair")} onChange={(e) => atualizar({ msg_sair: e.target.value })} /></Campo>
          </div>
        </>
      );
    case "cnpj":
      return (
        <>
          <Campo label="Variável com o CNPJ" ajuda="Nome da variável criada na Pergunta anterior (ex.: cnpj). Aceita pontos, barra e traço.">
            <Input value={s("origem")} placeholder="cnpj" onChange={(e) => atualizar({ origem: e.target.value.replace(/[{}\s]/g, "") })} />
          </Campo>
          <Campo label="Prefixo das variáveis" ajuda={`Cria {{${s("prefixo") || "empresa"}_razao_social}}, _nome_fantasia, _cidade, _uf, _situacao, _endereco, _bairro, _cep, _telefone, _email, _atividade`}>
            <Input value={s("prefixo")} placeholder="empresa" onChange={(e) => atualizar({ prefixo: e.target.value.replace(/[^a-zA-Z0-9_]/g, "") })} />
          </Campo>
          <div className="flex items-center justify-between gap-3 rounded-md border p-3">
            <Label htmlFor="cnpj-salvar" className="text-sm font-normal">Salvar no cadastro do contato<span className="block text-xs text-muted-foreground">Grava CNPJ, razão social, cidade, UF e demais dados nos campos do contato</span></Label>
            <Switch id="cnpj-salvar" checked={d["salvar_contato"] === true} onCheckedChange={(v) => atualizar({ salvar_contato: v })} />
          </div>
          <p className="text-xs text-muted-foreground">Mesma consulta da tela de Empresas. Saída <strong>Encontrado</strong> quando o CNPJ existe; senão segue por <strong>Não encontrado / inválido</strong>.</p>
        </>
      );
    case "http": {
      const metodo = s("metodo") || "GET";
      const repetir = d["repetir"] === true;
      const rep = configRepeticao({ ...d, repetir: true });
      const v = s("variavel") || "resposta";
      return (
        <>
          <ModelosDoBloco d={d} atualizar={atualizar} />
          <Campo label="Método">
            <Select value={s("metodo") || "GET"} onValueChange={(v) => atualizar({ metodo: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
              </SelectContent>
            </Select>
          </Campo>
          <Campo label="Endereço (URL)" ajuda="Aceita variáveis, ex.: https://api.site.com/clientes?tel={{telefone}}">
            <CampoFluxo linha mono value={s("url")} onChange={(v) => atualizar({ url: v })} />
          </Campo>
          <Campo label="Cabeçalhos" ajuda="Um por linha, ex.: Authorization: Bearer SEU_TOKEN">
            <CampoFluxo rows={3} mono value={s("cabecalhos")} onChange={(v) => atualizar({ cabecalhos: v })} />
          </Campo>
          {!["GET", "DELETE"].includes(s("metodo") || "GET") && (
            <Campo label="Corpo (JSON)" ajuda='Ex.: {"telefone": "{{telefone}}"}'>
              <CampoFluxo rows={5} mono value={s("corpo")} onChange={(v) => atualizar({ corpo: v })} />
            </Campo>
          )}
          <Campo label="Guardar resposta em" ajuda={`Use {{${s("variavel") || "resposta"}.campo}} nas mensagens, ou trate listas no bloco JavaScript. O status fica em {{${s("variavel") || "resposta"}_status}}.`}>
            <Input value={s("variavel")} onChange={(e) => atualizar({ variavel: e.target.value })} />
          </Campo>
          <fieldset className="min-w-0 space-y-3 rounded-md border p-3">
            <legend className="px-1 text-sm font-medium">Se a requisição der erro</legend>
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="http-repetir" className="text-sm font-normal">Tentar de novo automaticamente<span className="block text-xs text-muted-foreground">Repete só erro temporário: API sem resposta, tempo esgotado, 429 ou 5xx. Erros como 400, 401, 403 e 404 não são repetidos.</span></Label>
              <Switch id="http-repetir" checked={repetir} onCheckedChange={(x) => atualizar(x ? { repetir: true, tentativas: rep.repeticoes, intervalo: rep.intervaloMs / 1000 } : { repetir: false })} />
            </div>
            {repetir && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Campo label="Repetir até">
                  <Select value={String(rep.repeticoes)} onValueChange={(x) => atualizar({ tentativas: Number(x) })}>
                    <SelectTrigger aria-label="Quantas vezes repetir"><SelectValue /></SelectTrigger>
                    <SelectContent sort={false}>
                      <SelectItem value="1">1 vez</SelectItem>
                      <SelectItem value="2">2 vezes</SelectItem>
                      <SelectItem value="3">3 vezes</SelectItem>
                    </SelectContent>
                  </Select>
                </Campo>
                <Campo label="Intervalo">
                  <Select value={String(rep.intervaloMs / 1000)} onValueChange={(x) => atualizar({ intervalo: Number(x) })}>
                    <SelectTrigger aria-label="Intervalo entre as tentativas"><SelectValue /></SelectTrigger>
                    <SelectContent sort={false}>
                      <SelectItem value="1">1 segundo</SelectItem>
                      <SelectItem value="2">2 segundos</SelectItem>
                      <SelectItem value="5">5 segundos</SelectItem>
                    </SelectContent>
                  </Select>
                </Campo>
              </div>
            )}
            {repetir && metodo !== "GET" && (
              <p role="note" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs">Atenção: com {metodo}, se a API demorar a responder e a chamada for repetida, a ação pode acontecer duas vezes do outro lado (por exemplo, dois cadastros). Use só se a API aceitar a mesma chamada repetida.</p>
            )}
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="http-sempre" className="text-sm font-normal">Seguir o fluxo mesmo se falhar<span className="block text-xs text-muted-foreground">O bloco passa a ter uma única saída. Ligado, a ligação da saída Falha é removida.</span></Label>
              <Switch id="http-sempre" checked={d["sempre_seguir"] === true} onCheckedChange={(x) => atualizar({ sempre_seguir: x })} />
            </div>
            <p className="text-xs text-muted-foreground">
              {d["sempre_seguir"] === true
                ? <>Para tratar o erro adiante, use uma Condição com <code>{`{{${v}_erro}}`}</code> (vazio quando deu certo) ou <code>{`{{${v}_status}}`}</code>.</>
                : <>A saída <strong>Falha</strong> só é usada {repetir ? "depois que as tentativas acabam ou quando o erro é definitivo" : "quando a requisição dá erro"}. O motivo fica em <code>{`{{${v}_erro}}`}</code>.</>}
              {" "}O total de chamadas fica em <code>{`{{${v}_tentativas}}`}</code>. Cada chamada espera até 10 segundos e o bloco inteiro, até 30.
            </p>
          </fieldset>
        </>
      );
    }
    case "codigo":
      return (
        <Campo label="Código JavaScript" ajuda="Use input.<variável> (respostas de API já vêm como objeto/lista). Faça return { nome: valor } — cada chave vira uma variável para os próximos blocos, ex.: {{lista}}.">
          <Textarea rows={16} spellCheck={false} className="font-mono text-xs" value={s("codigo")} onChange={(e) => atualizar({ codigo: e.target.value })} />
        </Campo>
      );
    case "mensagem":
      return <>{texto("Mensagem", "texto", "Use {{nome}} ou {{protocolo}} para inserir variáveis. Com mídia, vira a legenda.")}<MidiaMensagem d={d} atualizar={atualizar} /></>;
    case "transbordo": case "encerrar":
      return texto("Mensagem", "texto", "Use {{nome}} para inserir variáveis");
    case "menu":
      return (
        <>
          <Campo label="Formato no WhatsApp" ajuda="Lista abre um botão com as opções para tocar. Se o WhatsApp recusar, vai como texto numerado.">
            <Select value={s("formato") || "texto"} onValueChange={(v) => atualizar({ formato: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="lista">Lista interativa (botão)</SelectItem>
                <SelectItem value="texto">Texto numerado (normal)</SelectItem>
              </SelectContent>
            </Select>
          </Campo>
          {s("formato") === "lista" && (
            <div className="grid grid-cols-2 gap-3">
              <Campo label="Título da lista"><Input value={s("lista_titulo")} placeholder="Opções" onChange={(e) => atualizar({ lista_titulo: e.target.value })} /></Campo>
              <Campo label="Texto do botão"><Input value={s("lista_botao")} placeholder="Ver opções" maxLength={20} onChange={(e) => atualizar({ lista_botao: e.target.value })} /></Campo>
            </div>
          )}
          {texto("Mensagem")}
          <div className="space-y-3 rounded-md border p-3">
            <p className="text-sm font-medium">Lista vinda de API (opcional)</p>
            <p className="text-xs text-muted-foreground">O cliente vê só o texto do rótulo; a linha inteira escolhida fica guardada para os próximos blocos.</p>
            <Campo label="Lista (variável)" ajuda="Ex.: resposta.data — preenchido, ignora as opções fixas abaixo.">
              <Input className="font-mono" value={s("lista_origem")} placeholder="resposta.data" onChange={(e) => atualizar({ lista_origem: e.target.value })} />
            </Campo>
            {s("lista_origem").trim() && (
              <>
                <Campo label="O que o cliente vê" ajuda="Use os campos de cada linha, ex.: {{condominio}} ({{torre}} - Unidade {{unidade}})">
                  <Input className="font-mono" value={s("lista_rotulo")} placeholder="{{nome}}" onChange={(e) => atualizar({ lista_rotulo: e.target.value })} />
                </Campo>
                <Campo label="Guardar linha escolhida em" ajuda={`Depois use {{${s("guardar_em") || "item_escolhido"}.condominio_id}}, {{${s("guardar_em") || "item_escolhido"}.adm_id}}…`}>
                  <Input className="font-mono" value={s("guardar_em")} placeholder="item_escolhido" onChange={(e) => atualizar({ guardar_em: e.target.value })} />
                </Campo>
              </>
            )}
          </div>
          <Campo label="Mensagem para resposta não entendida" ajuda="Enviada antes de repetir as opções quando o cliente responde algo fora da lista (ex.: “oi”).">
            <Input value={s("msg_invalida")} placeholder="Desculpe, não conseguimos entender. Por favor, selecione uma das opções de resposta." onChange={(e) => atualizar({ msg_invalida: e.target.value })} />
          </Campo>
          {!s("lista_origem").trim() && texto("Opções", "opcoes", "Uma opção por linha — cada uma vira uma saída. Pode usar {{variavel}} com várias linhas (máx. 10 na lista).")}
        </>
      );
    case "pergunta":
      return (
        <>
          {texto("Pergunta")}
          <Campo label="Guardar resposta em" ajuda="Pode ser a chave de um campo personalizado">
            <Input value={s("variavel")} onChange={(e) => atualizar({ variavel: e.target.value })} />
          </Campo>
        </>
      );
    case "condicao":
      return (
        <>
          <Campo label="Variável"><Input value={s("variavel")} onChange={(e) => atualizar({ variavel: e.target.value })} /></Campo>
          <Campo label="Operador">
            <Select value={s("operador")} onValueChange={(v) => atualizar({ operador: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="igual">É igual a</SelectItem>
                <SelectItem value="diferente">É diferente de</SelectItem>
                <SelectItem value="contem">Contém</SelectItem>
                <SelectItem value="nao_contem">Não contém</SelectItem>
                <SelectItem value="maior">Maior que (número)</SelectItem>
                <SelectItem value="maior_igual">Maior ou igual a (número)</SelectItem>
                <SelectItem value="menor">Menor que (número)</SelectItem>
                <SelectItem value="menor_igual">Menor ou igual a (número)</SelectItem>
                <SelectItem value="vazio">Está vazio</SelectItem>
                <SelectItem value="preenchido">Está preenchido</SelectItem>
              </SelectContent>
            </Select>
          </Campo>
          <Campo label="Valor"><CampoFluxo linha value={s("valor")} onChange={(v) => atualizar({ valor: v })} /></Campo>
          <p className="text-xs text-muted-foreground">Se a regra for verdadeira segue pela saída <b>Sim</b>; senão (else) pela saída <b>Não</b>.</p>
        </>
      );
    case "switch":
      return (
        <>
          <Campo label="Variável" ajuda="Ex.: opcao, resposta.status"><Input value={s("variavel")} onChange={(e) => atualizar({ variavel: e.target.value })} /></Campo>
          <Campo label="Comparação">
            <Select value={s("operador") || "igual"} onValueChange={(v) => atualizar({ operador: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="igual">É igual a</SelectItem>
                <SelectItem value="contem">Contém</SelectItem>
                <SelectItem value="maior">Maior que (número)</SelectItem>
                <SelectItem value="maior_igual">Maior ou igual a (número)</SelectItem>
                <SelectItem value="menor">Menor que (número)</SelectItem>
                <SelectItem value="menor_igual">Menor ou igual a (número)</SelectItem>
              </SelectContent>
            </Select>
          </Campo>
          <Campo label="Casos (um por linha)" ajuda="Cada linha vira uma saída no bloco. O primeiro caso verdadeiro vence; nenhum → saída Padrão.">
            <Textarea rows={5} value={s("casos")} onChange={(e) => atualizar({ casos: e.target.value })} />
          </Campo>
        </>
      );
    case "horario":
      return (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Campo label="Abre"><Input type="time" value={s("inicio")} onChange={(e) => atualizar({ inicio: e.target.value })} /></Campo>
            <Campo label="Fecha"><Input type="time" value={s("fim")} onChange={(e) => atualizar({ fim: e.target.value })} /></Campo>
          </div>
          <Campo label="Dias" ajuda="Ex.: seg,ter,qua,qui,sex"><Input value={s("dias")} onChange={(e) => atualizar({ dias: e.target.value })} /></Campo>
        </>
      );
    case "atraso":
      return <Campo label="Segundos"><Input type="number" min={1} value={s("segundos")} onChange={(e) => atualizar({ segundos: Number(e.target.value) })} /></Campo>;
    case "kanban": {
      const daQuadro = etapas
        .filter((e) => String(pick(e, ["kanban_nome_id", "kanban_id"]) ?? "") === s("quadro_id"))
        .sort((a, b) => Number(a["ordem"] ?? 0) - Number(b["ordem"] ?? 0));
      return (
        <>
          <Campo label="Quadro">
            <Select value={s("quadro_id")} onValueChange={(v) => atualizar({ quadro_id: v, etapa_id: "" })}>
              <SelectTrigger><SelectValue placeholder="Escolha o quadro" /></SelectTrigger>
              <SelectContent>
                {quadros.map((q) => <SelectItem key={String(q["id"])} value={String(q["id"])}>{pick<string>(q, ["nome", "descricao", "titulo"])}</SelectItem>)}
              </SelectContent>
            </Select>
          </Campo>
          <Campo label="Mover para a etapa">
            <Select value={s("etapa_id")} onValueChange={(v) => atualizar({ etapa_id: v })} disabled={!s("quadro_id")}>
              <SelectTrigger><SelectValue placeholder="Escolha a etapa" /></SelectTrigger>
              <SelectContent>
                {daQuadro.map((e) => (
                  <SelectItem key={String(e["id"])} value={String(e["id"])}>
                    <span className="flex items-center gap-2">
                      <span className={cn("size-2.5 rounded-full", corEtapa(e["cor"]).className)} />
                      {pick<string>(e, ["descricao", "nome", "titulo"])}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Campo>
          <Campo label="Prioridade">
            <Select value={s("prioridade") || "normal"} onValueChange={(v) => atualizar({ prioridade: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="normal">Normal</SelectItem>
                <SelectItem value="alta">Alta</SelectItem>
              </SelectContent>
            </Select>
          </Campo>
          <Campo label="Atalho de entrada direta (#)" ajuda="Se a 1ª mensagem do cliente tiver esta #tag, o robô pula o início e começa neste bloco. Separe várias por vírgula. Vazio: usa o nome do quadro.">
            <Input
              value={s("atalho")}
              placeholder={`#${tagDoKanban(pick<string>(quadros.find((q) => String(q["id"]) === s("quadro_id")) ?? {}, ["nome", "descricao", "titulo"]) ?? "") || "oferta"}`}
              onChange={(e) => atualizar({ atalho: e.target.value })}
            />
          </Campo>
        </>
      );
    }
    case "atribuir":
      return (
        <>
          <Campo label="Como distribuir">
            <Select value={s("modo")} onValueChange={(v) => atualizar({ modo: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="roleta">Roleta entre atendentes</SelectItem>
                <SelectItem value="fila">Fila do departamento</SelectItem>
              </SelectContent>
            </Select>
          </Campo>
          <Campo label="Departamento (quadro do Kanban)" ajuda="Escolha o quadro e a etapa onde o card cai ao passar para a equipe.">
            <Select value={s("quadro_id")} onValueChange={(v) => atualizar({ quadro_id: v, etapa_id: "", departamento: pick<string>(quadros.find((q) => String(q["id"]) === v) ?? {}, ["nome", "descricao", "titulo"]) ?? "" })}>
              <SelectTrigger><SelectValue placeholder="Escolha o quadro" /></SelectTrigger>
              <SelectContent>
                {[...quadros].sort((a, b) => String(pick(a, ["nome", "descricao", "titulo"]) ?? "").localeCompare(String(pick(b, ["nome", "descricao", "titulo"]) ?? ""))).map((q) => <SelectItem key={String(q["id"])} value={String(q["id"])}>{pick<string>(q, ["nome", "descricao", "titulo"])}</SelectItem>)}
              </SelectContent>
            </Select>
          </Campo>
          <Campo label="Etapa de destino">
            <Select value={s("etapa_id")} onValueChange={(v) => atualizar({ etapa_id: v })} disabled={!s("quadro_id")}>
              <SelectTrigger><SelectValue placeholder="Escolha a etapa" /></SelectTrigger>
              <SelectContent>
                {etapas
                  .filter((e) => String(pick(e, ["kanban_nome_id", "kanban_id"]) ?? "") === s("quadro_id"))
                  .sort((a, b) => Number(a["ordem"] ?? 0) - Number(b["ordem"] ?? 0))
                  .map((e) => (
                    <SelectItem key={String(e["id"])} value={String(e["id"])}>
                      <span className="flex items-center gap-2">
                        <span className={cn("size-2.5 rounded-full", corEtapa(e["cor"]).className)} />
                        {pick<string>(e, ["descricao", "nome", "titulo"])}
                      </span>
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Campo>
          <Campo label="Prioridade">
            <Select value={s("prioridade") || "normal"} onValueChange={(v) => atualizar({ prioridade: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="alta">Alta</SelectItem>
                <SelectItem value="normal">Normal</SelectItem>
              </SelectContent>
            </Select>
          </Campo>
        </>
      );
    case "campo": {
      const filtrados = campos.filter((c) => !s("template") || s("template") === "todos" || String(c["template"] ?? "geral") === s("template")).sort((x, y) => String(x["label"] || x["chave"]).localeCompare(String(y["label"] || y["chave"])));
      const modo = s("modo") || "linhas";
      const linhas: { chave: string; valor: string }[] = Array.isArray(d["linhas"]) ? (d["linhas"] as { chave: string; valor: string }[]) : s("chave") ? [{ chave: s("chave"), valor: s("valor") }] : [];
      const setLinhas = (ls: { chave: string; valor: string }[]) => atualizar({ linhas: ls, chave: "", valor: "" });
      const origem = s("origem").replace(/^\{\{\s*|\s*\}\}$/g, "") || "item_escolhido";
      return (
        <>
          <Campo label="Grupo de campos" ajuda="Filtra os campos pelo modelo (ex.: do Kanban Oferta). Os valores ficam gravados no contato da conversa.">
            <Select value={s("template") || "todos"} onValueChange={(v) => atualizar({ template: v, ...(modo === "json" ? { chaves: campos.filter((c) => v === "todos" || String(c["template"] ?? "geral") === v).map((c) => String(c["chave"])) } : {}) })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="todos">Todos</SelectItem>
                {[...new Set(campos.map((c) => String(c["template"] ?? "geral")))].sort().map((t) => <SelectItem key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</SelectItem>)}
              </SelectContent>
            </Select>
          </Campo>
          <Campo label="Como preencher">
            <Select value={modo} onValueChange={(v) => atualizar(v === "json" ? { modo: v, chaves: filtrados.map((c) => String(c["chave"])) } : { modo: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="json">Automático: todos os dados de uma variável (JSON)</SelectItem>
                <SelectItem value="linhas">Escolher campo por campo</SelectItem>
              </SelectContent>
            </Select>
          </Campo>
          {modo === "json" ? (
            <>
              <Campo label="Variável com os dados" ajuda="Ex.: item_escolhido (a unidade escolhida no menu). Cada informação com o mesmo nome de um campo personalizado é gravada.">
                <Input value={s("origem")} onChange={(e) => atualizar({ origem: e.target.value })} placeholder="item_escolhido" />
              </Campo>
              <div className="rounded-md border p-3 text-sm space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{filtrados.filter((c) => (d["chaves"] as string[] | undefined)?.includes(String(c["chave"]))).length} de {filtrados.length} campos serão gravados</span>
                  <Button type="button" size="sm" variant="outline" onClick={() => atualizar({ chaves: filtrados.map((c) => String(c["chave"])) })}>Marcar todos</Button>
                </div>
                <div className="max-h-56 overflow-auto space-y-1">
                  {filtrados.map((c) => {
                    const k = String(c["chave"]);
                    const lista = Array.isArray(d["chaves"]) ? (d["chaves"] as string[]) : [];
                    const on = lista.includes(k);
                    return (
                      <label key={k} className="flex items-center justify-between gap-2 py-0.5">
                        <span>{String(c["label"] || k)} <span className="text-muted-foreground text-xs">({`{{${origem}.${k}}}`})</span></span>
                        <Switch checked={on} onCheckedChange={(v) => atualizar({ chaves: v ? [...lista, k] : lista.filter((x) => x !== k) })} />
                      </label>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-2">
              {linhas.map((l, i) => (
                <div key={i} className="flex items-start gap-2">
                  <div className="w-1/2">
                    <Select value={l.chave} onValueChange={(v) => setLinhas(linhas.map((x, j) => (j === i ? { ...x, chave: v } : x)))}>
                      <SelectTrigger><SelectValue placeholder="Escolha o campo" /></SelectTrigger>
                      <SelectContent>
                        {filtrados.map((c) => <SelectItem key={String(c["id"])} value={String(c["chave"])}>{String(c["label"] || c["chave"])}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex-1"><CampoFluxo linha value={l.valor} onChange={(v) => setLinhas(linhas.map((x, j) => (j === i ? { ...x, valor: v } : x)))} /></div>
                  <Button type="button" size="icon" variant="ghost" aria-label="Remover campo" onClick={() => setLinhas(linhas.filter((_, j) => j !== i))}><X className="h-4 w-4" /></Button>
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setLinhas([...linhas, { chave: "", valor: "" }])}>+ Adicionar campo</Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setLinhas(filtrados.map((c) => ({ chave: String(c["chave"]), valor: `{{${origem}.${String(c["chave"])}}}` })))}>Preencher todos a partir de {`{{${origem}}}`}</Button>
              </div>
              <p className="text-xs text-muted-foreground">Use {"{{variavel}}"} ou {"{{item_escolhido.unidade}}"} para gravar dados do cliente ou da API.</p>
            </div>
          )}
        </>
      );
    }
    case "subfluxo":
      return (
        <Campo label="Fluxo a executar" ajuda="A conversa continua a partir do início do fluxo escolhido, mantendo as respostas já coletadas.">
          <Select value={s("fluxo_id")} onValueChange={(v) => atualizar({ fluxo_id: v })}>
            <SelectTrigger><SelectValue placeholder="Escolha o fluxo" /></SelectTrigger>
            <SelectContent>
              {fluxos.map((f) => <SelectItem key={String(f["id"])} value={String(f["id"])}>{String(f["nome"])}{f["ativo"] ? "" : " (inativo)"}</SelectItem>)}
            </SelectContent>
          </Select>
        </Campo>
      );
    case "ia":
      return <IaPropriedades d={d} atualizar={atualizar} />;
    default:
      return null;
  }
}
