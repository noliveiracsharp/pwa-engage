import { nomeParaEquipe } from "@/lib/nome-atendimento";
import { usePagePermissions } from "@/hooks/usePagePermissions";
import { useKanbansPermitidos } from "@/hooks/useKanbansPermitidos";
import { ProtocoloBadge } from "@/components/atendimentos/ProtocoloBadge";
import { lazy, Suspense, type ComponentType, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, MessageSquare, PanelLeftClose, PanelLeftOpen, Plus, Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NovoAtendimentoDialog } from "@/components/atendimentos/NovoAtendimentoDialog";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useTableRows, rowId, text } from "@/lib/crud";
import { pick, type Row } from "@/lib/row";
import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ChatPainel } from "@/components/atendimentos/ChatPainel";
import { ContatoPainel } from "@/components/atendimentos/ContatoPainel";
import { BloqueiosDialog, SeloBloqueado, useBloqueados } from "@/components/atendimentos/Bloqueios";
import { Ban } from "lucide-react";
import {
  A, M, corEtiqueta, dataDe, fotoPessoa, horaCurta, iniciais, isCliente, isEncerrado, isIA, nomePessoa, telefonePessoa,
} from "@/lib/atendimentos";
import { AvaliacaoSelo } from "@/components/atendimentos/Pesquisa";
import { BuscaAtendimentosDialog } from "@/components/atendimentos/BuscaAtendimentosDialog";
import { useGestaoAtendimentos } from "@/hooks/useGestaoAtendimentos";
import { atendimentoNoEscopo } from "@/lib/atendimentos-escopo";
import { ConteudoAbaFilha, useAbasFilhas } from "@/components/layout/SubmenuTabs";
import { empresaUsaAgentes } from "@/lib/agentes";

export const Route = createFileRoute("/_authenticated/atendimentos")({
  staticData: { sitemap: false },
  validateSearch: (search: Record<string, unknown>): { id?: string | undefined; novo?: string | undefined } => ({
    id: typeof search["id"] === "string" ? search["id"] : undefined,
    ...(search["novo"] === "1" || search["novo"] === 1 ? { novo: "1" } : {}),
  }),
  head: () => ({
    meta: [
      { title: "Atendimentos — ConectCon HUB" },
      { name: "description", content: "Converse com as pessoas em um chat multicanal." },
      { property: "og:title", content: "Atendimentos — ConectCon HUB" },
      { property: "og:description", content: "Converse com as pessoas em um chat multicanal." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AtendimentosPage,
});

type Rapido = "equipe" | "todos" | "historico" | "minhas" | "aguardando" | "ia" | "encerrados";
const RAPIDOS_BASE: { key: Rapido; label: string }[] = [
  { key: "minhas", label: "Ativos" },
  { key: "aguardando", label: "Aguardando" },
  { key: "ia", label: "Leads / IA" },
];
type Sub = "todas" | "naolidas" | "grupos";
const SUBS: { key: Sub; label: string }[] = [
  { key: "todas", label: "Todas" },
  { key: "naolidas", label: "Não lidas" },
  { key: "grupos", label: "Grupos" },
];
const naoLidasDe = (a: Row) => { const c = A.naoLidas.find((k) => k in a); return c ? Number(a[c]) || 0 : 0; };

const byId = (rows: Row[]) => new Map(rows.map((r) => [text(rowId(r)), r]));

const DashboardAba = lazy(() => import("@/routes/_authenticated/atendimentos_.dashboard").then((m) => ({ default: m.Route.options.component as ComponentType })));

type AbaAtendimentos = "chat" | "dash" | "agentes";

/**
 * Uma única barra de abas: Atendimentos, Dashboard (gestores) e Agentes (função filha de Atendimentos,
 * só na empresa que ligou o recurso). Dashboard e Agentes só carregam ao abrir a aba.
 */
function AtendimentosPage() {
  const { isMaster, empresa } = useAuth();
  const perm = usePagePermissions("/atendimentos/gerencial");
  const permChat = usePagePermissions("/atendimentos");
  const { gestor } = useGestaoAtendimentos();
  const gerencial = isMaster || (gestor && perm.canRead);
  // Aba Agentes: o perfil tem a função filha liberada e a empresa em uso ligou o recurso.
  const temAgentes = useAbasFilhas().some((a) => a.path === "/agentes");
  const comAgentes = temAgentes && empresaUsaAgentes(empresa);
  // As conversas exigem leitura em Atendimentos (ou na visão gerencial): quem chegou aqui só por Agentes não as recebe.
  const carregando = !isMaster && (permChat.loading || perm.loading);
  const comChat = isMaster || permChat.canRead || perm.canRead;
  const [aba, setAba] = useState<AbaAtendimentos>("chat");
  const abas: { k: AbaAtendimentos; label: string }[] = [
    ...(comChat ? [{ k: "chat" as const, label: "Atendimentos" }] : []),
    ...(gerencial ? [{ k: "dash" as const, label: "Dashboard" }] : []),
    ...(comAgentes ? [{ k: "agentes" as const, label: "Agentes" }] : []),
  ];
  const ativa = abas.some((a) => a.k === aba) ? aba : abas[0]?.k ?? "chat";
  if (carregando) return <p className="text-sm text-muted-foreground">Carregando…</p>;
  if (abas.length === 0) {
    return (
      <div className="mx-auto max-w-xl space-y-2 rounded-xl border bg-card p-6 text-center">
        <h2 className="text-lg font-semibold">{temAgentes ? "Agentes de Diagnóstico não estão ativados nesta empresa" : "Sem acesso a Atendimentos"}</h2>
        <p className="text-sm text-muted-foreground">{temAgentes
          ? "Seu perfil acessa apenas os Agentes, e esta empresa não usa o recurso. Ele é ligado em Empresas, na chave “Usa Agentes de Diagnóstico”."
          : "Seu perfil não tem leitura liberada nesta tela. Fale com o administrador do sistema."}</p>
      </div>
    );
  }
  if (abas.length === 1 && ativa === "chat") return <AtendimentosChat />;
  return (
    <div className="flex flex-col">
      <div className="-mx-4 -mt-4 mb-4 flex min-w-0 overflow-x-auto border-b border-border bg-card px-3 py-1.5 sm:-mx-6 sm:-mt-6">
        <div role="group" aria-label="Seções de Atendimentos" className="inline-flex shrink-0 gap-1 rounded-lg bg-muted p-1">
          {abas.map(({ k, label }) => (
            <button key={k} type="button" onClick={() => setAba(k)} aria-pressed={ativa === k}
              className={cn("whitespace-nowrap rounded-md px-2 py-1 text-sm transition-colors sm:px-3", ativa === k ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {ativa === "chat" ? <AtendimentosChat comAbas /> : ativa === "dash" ? (
        <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}><DashboardAba /></Suspense>
      ) : <ConteudoAbaFilha path="/agentes" />}
    </div>
  );
}

function AtendimentosChat({ comAbas = false }: { comAbas?: boolean }) {
  const { id } = Route.useSearch();
  const navigate = useNavigate();
  const { isMaster, usuario, empresa } = useAuth();
  const usuarioId = usuario ? text(rowId(usuario)) : "";
  const empresaId = empresa ? text(rowId(empresa)) : "";
  const { gestor } = useGestaoAtendimentos();

  // Abrir por ID (busca, Kanban, protocolo ou duplicidade) também confirma o acesso no banco.
  const { data: detalhe, isLoading: carregandoDetalhe, error: erroDetalhe } = useQuery({
    queryKey: ["atendimento-autorizado", empresaId, usuarioId, gestor, id],
    enabled: !!id && !!usuarioId && !!empresaId,
    staleTime: 0,
    refetchInterval: 20_000,
    queryFn: async (): Promise<Row | null> => {
      const { data, error } = await supabase.rpc("fn_atendimentos_aviso" as never, { p_atendimento_id: id } as never);
      if (error) throw error;
      return data && typeof data === "object" && !Array.isArray(data) ? data as Row : null;
    },
  });

  // Tela inteira por procedures (sem consultas diretas): conversas + cadastros de apoio.
  const { data: painelRpc = [], isLoading, error: erroPainel } = useQuery({
    queryKey: ["table", "atendimentos", "painel", empresaId || "todas"],
    staleTime: 30_000,
    refetchInterval: 60_000,
    queryFn: async (): Promise<Row[]> => {
      const { data, error } = await supabase.rpc("fn_atendimentos_painel_v2" as never, { p_empresa_id: empresaId || null } as never);
      if (error) throw error;
      return (Array.isArray(data) ? data : []) as unknown as Row[];
    },
  });
  const { data: apoio, error: erroApoio } = useQuery({
    queryKey: ["atendimentos-apoio", empresaId || "todas"],
    staleTime: 60_000,
    queryFn: async (): Promise<Record<string, Row[]>> => {
      const { data, error } = await supabase.rpc("fn_atendimentos_apoio" as never, { p_empresa_id: empresaId || null } as never);
      if (error) throw error;
      return (data ?? {}) as Record<string, Row[]>;
    },
  });
  const erroTela = erroPainel ?? erroApoio;
  const [escolhidos, setEscolhidos] = useState<Row[]>([]);
  const atendimentos = useMemo(() => {
    const ids = new Set(painelRpc.map((a) => text(rowId(a))));
    return [...painelRpc, ...escolhidos.filter((e) => !ids.has(text(rowId(e))))];
  }, [painelRpc, escolhidos]);
  const [novoAberto, setNovoAberto] = useState(false);
  const { data: pessoasTodas = [] } = useTableRows("pessoas", novoAberto);
  const pessoasRpc = useMemo(() => atendimentos.map((a) => a["_pessoa"] as Row | null).filter((p): p is Row => !!p), [atendimentos]);
  const pessoas = novoAberto && pessoasTodas.length ? pessoasTodas : pessoasRpc;
  useEffect(() => {
    const canal = supabase.channel(`at-apoio-${empresaId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "usuarios" }, () => void qcLista.invalidateQueries({ queryKey: ["atendimentos-apoio", empresaId || "todas"] }))
      .subscribe();
    return () => { void supabase.removeChannel(canal); };
  }, [empresaId]);
  const instancias = useMemo(() => apoio?.["instancias"] ?? [], [apoio]);
  const allKanbans = useMemo(() => apoio?.["kanbans"] ?? [], [apoio]);
  const etapas = useMemo(() => apoio?.["etapas"] ?? [], [apoio]);
  const etiquetas = useMemo(() => apoio?.["etiquetas"] ?? [], [apoio]);
  const usuarios = useMemo(() => apoio?.["usuarios"] ?? [], [apoio]);
  const notas = useMemo(() => apoio?.["notas"] ?? [], [apoio]);
  const vinculos = (campo: "_etiquetas" | "_participantes", chave: string): Row[] =>
    atendimentos.flatMap((a) => (Array.isArray(a[campo]) ? (a[campo] as unknown[]) : []).map((v) => ({ atendimento_id: rowId(a), [chave]: v })));
  const vincEt = useMemo(() => vinculos("_etiquetas", "etiqueta_id"), [atendimentos]); // eslint-disable-line react-hooks/exhaustive-deps
  const participantes = useMemo(() => vinculos("_participantes", "usuario_id"), [atendimentos]); // eslint-disable-line react-hooks/exhaustive-deps
  const qcLista = useQueryClient();
  // Lista ao vivo: novos chamados e transferências aparecem sem recarregar.
  useEffect(() => {
    const ch = supabase.channel("at-lista").on("postgres_changes", { event: "*", schema: "public", table: "atendimentos" }, (payload) => {
      // Aplica a mudança na hora (assumir/transferir) sem esperar nova consulta.
      const novo = payload.new as Row | undefined;
      const nid = novo ? text(rowId(novo)) : "";
      if (nid) {
        qcLista.setQueriesData<Row[] | null>({ queryKey: ["table", "atendimentos", "painel"] }, (old) =>
          Array.isArray(old) ? old.map((a) => (text(rowId(a)) === nid ? { ...a, ...novo } : a)) : old);
      }
      void qcLista.invalidateQueries({ queryKey: ["atendimento-autorizado"] });
      // A assinatura global invalida lista e selo juntos, sem outra recarga em cascata.
    }).subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [qcLista]);
  

  const ultimas = useMemo(() => {
    const map = new Map<string, Row>();
    for (const a of atendimentos) { const m = a["_ultima"] as Row | null; if (m) map.set(text(rowId(a)), m); }
    return map;
  }, [atendimentos]);
  const acessoKb = useKanbansPermitidos();
  const gerencial = gestor;

  const kanbans = useMemo(() => {
    if (isMaster || gerencial) return allKanbans;
    return allKanbans.filter((k) => acessoKb.pode(rowId(k)));
  }, [isMaster, gerencial, allKanbans, acessoKb]);

  // Transferência: qualquer atendente pode enviar a conversa para outro departamento ativo da empresa (ex.: Suporte).
  const kanbansDestino = useMemo(
    () =>
      allKanbans
        .filter((k) => k["status"] !== false)
        .filter((k) => { const e = pick(k, ["empresa_id", "id_empresa"]); return !empresaId || e === undefined || e === null || text(e) === empresaId; })
        .sort((a, b) => text(pick(a, ["nome", "descricao"])).localeCompare(text(pick(b, ["nome", "descricao"])), "pt-BR")),
    [allKanbans, empresaId],
  );

  const instanciasAtivas = useMemo(
    () => instancias.filter((i) => i["status"] !== false && String(i["finalidade"] ?? "").toLowerCase() !== "notificacoes" && (!empresaId || !("empresa_id" in i) || text(i["empresa_id"]) === empresaId)),
    [instancias, empresaId],
  );

  const [instFiltro, setInstFiltro] = useState("todas");
  const [depFiltro, setDepFiltro] = useState("todos");
  const RAPIDOS = useMemo(() => gerencial ? [...RAPIDOS_BASE, { key: "equipe" as Rapido, label: "Equipe" }] : RAPIDOS_BASE, [gerencial]);
  const EXTRAS = useMemo(() => [{ key: "encerrados" as Rapido, label: "Encerrados" }, gerencial ? { key: "todos" as Rapido, label: "Todos" } : { key: "historico" as Rapido, label: "Histórico" }], [gerencial]);
  const [sub, setSub] = useState<Sub>("todas");
  const [rapido, setRapido] = useState<Rapido>("minhas");
  useEffect(() => { if (!gerencial && (rapido === "todos" || rapido === "equipe")) setRapido("minhas"); if (gerencial && rapido === "historico") setRapido("todos"); }, [gerencial, rapido]);
  const [busca, setBusca] = useState("");
  const [buscaModo, setBuscaModo] = useState<"encerrados" | "todos" | "historico" | null>(null);
  const [painel, setPainel] = useState(true);
  const [transferenciaAberta, setTransferenciaAberta] = useState(false);
  useEffect(() => setTransferenciaAberta(false), [id, empresaId]);
  const [listaAberta, setLista] = useState(true);
  const [bloqAberto, setBloqAberto] = useState(false);
  const empresaBloq = empresaId;
  const bloqueioDe = useBloqueados(empresaId);
  const { novo: novoSearch } = Route.useSearch();
  const navAt = Route.useNavigate();
  useEffect(() => {
    if (novoSearch !== "1") return;
    setNovoAberto(true);
    void navAt({ search: (s: Record<string, unknown>) => ({ ...s, novo: undefined }), replace: true } as never);
  }, [novoSearch]);

  const pessoasMap = useMemo(() => byId(pessoas), [pessoas]);
  const instMap = useMemo(() => byId(instancias), [instancias]);
  // Canal único: já vem selecionado.
  useEffect(() => {
    if (instanciasAtivas.length === 1 && instFiltro === "todas") setInstFiltro(text(rowId(instanciasAtivas[0]!)));
  }, [instanciasAtivas, instFiltro]);
  const etMap = useMemo(() => byId(etiquetas), [etiquetas]);
  const kbMap = useMemo(() => byId(allKanbans), [allKanbans]);
  const autores = useMemo(
    () => new Map(usuarios.map((u) => [text(rowId(u)), nomeParaEquipe(u, text(pick(u, ["nome", "name", "email"])))])),
    [usuarios],
  );

  const meuParticipa = useMemo(() => new Set(participantes.filter((x) => text(x["usuario_id"]) === usuarioId).map((x) => text(x["atendimento_id"]))), [participantes, usuarioId]);
  const visiveis = useMemo(() => {
    const permitidos = new Set(kanbans.map((k) => text(rowId(k))));
    // Sem departamento (triagem, ex.: chegou só uma imagem): a equipe precisa ver, senão o chamado fica num limbo.
    return atendimentos.filter((a) => (detalhe && String(detalhe["empresa_id"] ?? "") === empresaId && text(rowId(detalhe)) === text(rowId(a))) || atendimentoNoEscopo(a, {
      gestor, usuarioId, empresaId,
      participa: meuParticipa.has(text(rowId(a))),
      departamentoPermitido: !text(pick(a, A.kanban)) || permitidos.has(text(pick(a, A.kanban))),
    }));
  }, [atendimentos, kanbans, gestor, usuarioId, empresaId, meuParticipa, detalhe]);
  function naAba(a: Row, aba: Rapido) {
    const enc = isEncerrado(a, etapas);
    if (aba === "encerrados") return enc;
    if (aba === "historico") return text(pick(a, A.responsavel)) === usuarioId || meuParticipa.has(text(rowId(a)));
    if (enc) return false; // Encerrados só aparecem nas abas "Encerrados"/"Histórico".
    if (aba === "minhas") return !!usuarioId && text(pick(a, A.responsavel)) === usuarioId;
    // Gestores: tudo que está com algum atendente da equipe.
    if (aba === "equipe") return !!text(pick(a, A.responsavel));
    if (aba === "aguardando") return !isIA(a) && !text(pick(a, A.responsavel));
    if (aba === "ia") return isIA(a);
    return true;
  }
  // Selos: conversas com mensagens novas (não lidas) em cada aba; em "Aguardando", toda conversa sem atendente.
  const selos = useMemo(() => {
    const m = new Map<Rapido, number>();
    for (const r of RAPIDOS) {
      if (r.key === "encerrados" || r.key === "historico") continue;
      m.set(r.key, visiveis.filter((a) => naAba(a, r.key) && (r.key === "aguardando" || naoLidasDe(a) > 0)).length);
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visiveis, etapas, usuarioId, meuParticipa, RAPIDOS]);

  const lista = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return visiveis
      .filter((a) => instFiltro === "todas" || text(pick(a, A.instancia)) === instFiltro)
      .filter((a) => depFiltro === "todos" || text(pick(a, A.kanban)) === depFiltro)
      // O atendimento aberto continua na lista mesmo depois de transferido (não "some" da tela de quem transferiu).
      .filter((a) => naAba(a, rapido) || (!!id && text(rowId(a)) === id))
      .filter((a) => sub === "todas" || (sub === "naolidas" ? naoLidasDe(a) > 0 : pessoasMap.get(text(pick(a, A.pessoa)))?.["is_group"] === true))
      .filter((a) => {
        if (!termo) return true;
        const p = pessoasMap.get(text(pick(a, A.pessoa)));
        const digitos = termo.replace(/\D/g, "");
        const alvo = `${nomePessoa(p)} ${telefonePessoa(p)} ${text(a["protocolo"])}`.toLowerCase();
        return alvo.includes(termo) || (digitos.length >= 3 && alvo.replace(/\D/g, "").includes(digitos));
      })
      .map((a) => {
        const ult = ultimas.get(text(rowId(a)));
        return { a, ult, quando: dataDe(ult, M.data) ?? dataDe(a, A.data) };
      })
      .sort((x, y) => (y.quando?.getTime() ?? 0) - (x.quando?.getTime() ?? 0));
  }, [atendimentos, etapas, kanbans, isMaster, usuarioId, instFiltro, depFiltro, rapido, sub, busca, pessoasMap, participantes, ultimas, visiveis, meuParticipa]);

  const encontrado = visiveis.find((a) => text(rowId(a)) === id);
  const ativo = detalhe && String(detalhe["empresa_id"] ?? "") === empresaId
    ? { ...encontrado, ...detalhe } : undefined;
  // Só tira da tela quando o atendimento aberto ACABOU de ser encerrado; abrir um já encerrado (busca/Kanban) deve funcionar.
  const estadoAnterior = useRef<{ id: string; encerrado: boolean } | null>(null);
  useEffect(() => {
    if (!ativo) return;
    const atual = { id: text(rowId(ativo)), encerrado: isEncerrado(ativo, etapas) };
    const ant = estadoAnterior.current;
    estadoAnterior.current = atual;
    if (ant && ant.id === atual.id && !ant.encerrado && atual.encerrado) {
      void navigate({ to: "/atendimentos", search: {}, replace: true });
    }
  }, [ativo, etapas, navigate]);
  useEffect(() => {
    if (typeof window !== "undefined" && window.innerWidth < 1024) setPainel(false);
  }, []);
  const abrir = (aid?: string) => navigate({ to: "/atendimentos", search: { id: aid }, replace: true });

  return (
    <div className={cn("flex overflow-hidden border-border bg-card", comAbas ? "-mx-4 -mb-4 -mt-4 h-[calc(var(--app-vh,100dvh)-7rem)] sm:-mx-6 sm:-mb-6" : "-m-4 h-[calc(var(--app-vh,100dvh)-4rem)] sm:-m-6")}>
      {/* Coluna 1 */}
      <aside className={cn("flex w-full flex-col border-r border-border md:w-80 lg:w-96", ativo && (listaAberta ? "hidden md:flex" : "hidden"))}>
        <div className="space-y-2 border-b border-border p-3">
          <div className="flex gap-2">
            <Button className="flex-1" onClick={() => setNovoAberto(true)}>
              <Plus className="mr-1 h-4 w-4" /> Iniciar Atendimento
            </Button>
            <Button variant="outline" size="icon" className="shrink-0" onClick={() => setBloqAberto(true)} aria-label="Contatos bloqueados" title="Contatos bloqueados">
              <Ban className="h-4 w-4" />
            </Button>
            <BloqueiosDialog open={bloqAberto} onOpenChange={setBloqAberto} empresaId={empresaBloq} />
            {ativo && (
              <Button variant="outline" size="icon" className="hidden shrink-0 md:inline-flex" onClick={() => setLista(false)} aria-label="Ocultar conversas" title="Ocultar conversas">
                <PanelLeftClose className="h-4 w-4" />
              </Button>
            )}
          </div>
          <NovoAtendimentoDialog
            open={novoAberto}
            onOpenChange={setNovoAberto}
            instancias={instanciasAtivas}
            kanbans={kanbans}
            etapas={etapas}
            pessoas={pessoas}
            etiquetas={etiquetas}
            onCriado={(aid) => abrir(aid)}
          />
          <div className="grid grid-cols-2 gap-2">
            <Select value={instFiltro} onValueChange={setInstFiltro}>
              <SelectTrigger className="h-9 text-xs"><SelectValue placeholder="Instância" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="todas">Todas as instâncias</SelectItem>
                {instanciasAtivas.map((i) => (
                  <SelectItem key={text(rowId(i))} value={text(rowId(i))}>
                    {text(pick(i, ["nome", "descricao"]))}
                    {pick(i, ["telefone", "numero"]) ? ` · ${text(pick(i, ["telefone", "numero"]))}` : ""}
                    {pick(i, ["tipo"]) ? ` (${text(i["tipo"])})` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={depFiltro} onValueChange={setDepFiltro}>
              <SelectTrigger className="h-9 text-xs"><SelectValue placeholder="Departamento" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="todos">Todos os departamentos</SelectItem>
                {kanbans.map((k) => (
                  <SelectItem key={text(rowId(k))} value={text(rowId(k))}>{text(pick(k, ["nome", "descricao"]))}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {buscaModo && (
            <BuscaAtendimentosDialog open onOpenChange={(v) => { if (!v) setBuscaModo(null); }} empresaId={empresaId} modo={buscaModo} usuarioId={usuarioId}
              onEscolher={(row) => { setEscolhidos((l) => [row, ...l.filter((x) => text(rowId(x)) !== text(rowId(row)))]); abrir(text(rowId(row))); }} />
          )}
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome, telefone ou protocolo" className="h-9 pl-8" />
          </div>
          <div className={cn("grid gap-1 rounded-lg bg-muted p-1", RAPIDOS.length > 3 ? "grid-cols-4" : "grid-cols-3")} role="tablist" aria-label="Situação das conversas">
            {RAPIDOS.map((r) => (
              <button key={r.key} type="button" role="tab" aria-selected={rapido === r.key} onClick={() => setRapido(r.key)}
                className={cn("flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs transition-colors",
                  rapido === r.key ? "bg-background font-semibold text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                <span className="truncate">{r.label}</span>
                {(selos.get(r.key) ?? 0) > 0 && (
                  <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-4 text-destructive-foreground" aria-label={`${selos.get(r.key)} novas`}>
                    {selos.get(r.key)}
                  </span>
                )}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            {SUBS.map((x) => (
              <button key={x.key} type="button" aria-pressed={sub === x.key} onClick={() => setSub(x.key)}
                className={cn("rounded-full px-3 py-1 text-xs transition-colors", sub === x.key ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground")}>
                {x.label}
              </button>
            ))}
            <div className="ml-auto flex gap-1">
              {EXTRAS.map((x) => (
                <button key={x.key} type="button" onClick={() => setBuscaModo(x.key as "encerrados" | "todos" | "historico")}
                  className="rounded-full px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground">
                  {x.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {erroTela && (
            <p role="alert" className="m-3 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
              Não foi possível carregar os atendimentos. Rode o script conectcon-atendimentos-tela-procedures.sql no SQL Editor e recarregue a página.
            </p>
          )}
          {isLoading && <p className="p-6 text-center text-sm text-muted-foreground">Carregando conversas…</p>}
          {!isLoading && !erroTela && lista.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">Nenhuma conversa encontrada.</p>}
          {lista.map(({ a, ult, quando }) => {
            const aid = text(rowId(a));
            const p = pessoasMap.get(text(pick(a, A.pessoa)));
            const nome = nomePessoa(p);
            const inst = instMap.get(text(pick(a, A.instancia)));
            const naoLidas = Number(pick(a, A.naoLidas) ?? 0);
            const ets = vincEt.filter((v) => text(v["atendimento_id"]) === aid).map((v) => etMap.get(text(pick(v, ["etiqueta_id", "etiquetas_id"])))).filter(Boolean) as Row[];
            const interna = ult?.["msg_interna"] === true;
            const enc = isEncerrado(a, etapas);
            let autorUlt = "";
            if (ult) {
              if (isCliente(ult)) autorUlt = nome.split(" ")[0] ?? "";
              else {
                const uid = text(pick(ult, M.usuario));
                if (uid && uid === usuarioId) autorUlt = interna ? "Você" : `Você — ${autores.get(uid) || "Atendente"}`;
                else if (uid) autorUlt = interna ? text(pick(usuarios.find((u) => text(rowId(u)) === uid), ["nome", "name", "email"])) || "Equipe" : autores.get(uid) || "Equipe";
                else autorUlt = /ia|bot/i.test(text(pick(ult, ["remetente_tipo"]))) ? "IA" : "Sistema";
              }
            }
            return (
              <button
                key={aid}
                type="button"
                onClick={() => abrir(aid)}
                className={cn("flex w-full gap-3 border-b border-border px-3 py-3 text-left transition-colors hover:bg-accent/60", aid === id && "bg-accent")}
              >
                <Avatar className="h-11 w-11 shrink-0">
                  {fotoPessoa(p) && <AvatarImage src={fotoPessoa(p)} alt={nome} />}
                  <AvatarFallback>{iniciais(nome)}</AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex min-w-0 items-center gap-1 font-medium text-foreground">{p?.["is_group"] === true && <Users className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label="Grupo" />}<span className="truncate">{nome}</span><ProtocoloBadge compacto protocolo={a["protocolo"]} /></p>
                    <span className={cn("shrink-0 text-[11px]", naoLidas > 0 ? "text-primary" : "text-muted-foreground")}>{horaCurta(quando)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex min-w-0 items-center gap-1 truncate text-sm text-muted-foreground">
                      {isIA(a) && <Bot className="h-3.5 w-3.5 shrink-0 text-primary" />}
                      <span className="truncate">
                        {autorUlt && <span className="font-medium text-foreground/80">{autorUlt}: </span>}
                        {ult ? (interna ? "📝 Nota interna" : text(pick(ult, M.texto)) || "Mídia") : (() => { const r = text(pick(a, A.responsavel)); return r ? (r === usuarioId ? "Com você" : `Com ${autores.get(r) || "atendente"}`) : "Aguardando atendente"; })()}
                      </span>
                    </p>
                    {naoLidas > 0 && (
                      <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground">{naoLidas}</span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {(() => { const k = kbMap.get(text(pick(a, A.kanban))); if (!k) return <span className="rounded-full border border-dashed px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">Triagem</span>; const cor = text(pick(k, ["cor_hex", "cor"])); return (
                      <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-medium", !cor && "bg-secondary text-secondary-foreground")} style={cor ? { backgroundColor: cor, color: "white" } : undefined}>
                        {text(pick(k, ["nome", "descricao"]))}
                      </span>); })()}
                    {inst && <Badge variant="outline" title="Linha de WhatsApp" className="h-5 px-1.5 text-[10px]">📱 {text(pick(inst, ["nome", "descricao"]))}</Badge>}
                    {(() => { const b = bloqueioDe(telefonePessoa(p)); return b ? <SeloBloqueado motivo={b.motivo} /> : null; })()}
                    {enc && <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">Encerrado</Badge>}
                    {enc && <AvaliacaoSelo atendimento={a} encerrado />}
                    {ets.map((e) => (
                      <span key={text(rowId(e))} className="rounded-full px-1.5 py-0.5 text-[10px] text-white" style={{ backgroundColor: corEtiqueta(e) }}>
                        {text(pick(e, ["descricao", "nome"]))}
                      </span>
                    ))}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {ativo && !listaAberta && (
        <button type="button" onClick={() => setLista(true)} aria-label="Mostrar conversas" title="Mostrar conversas"
          className="hidden w-10 shrink-0 flex-col items-center gap-2 border-r border-border bg-card pt-3 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground md:flex">
          <PanelLeftOpen className="h-5 w-5" />
          <span className="text-[11px] font-medium [writing-mode:vertical-rl]">Conversas</span>
        </button>
      )}

      {/* Coluna 2 */}
      {ativo ? (
        <ChatPainel
          atendimento={ativo}
          pessoa={(ativo["_pessoa"] as Row | undefined) ?? pessoasMap.get(text(pick(ativo, A.pessoa)))}
          instancia={instMap.get(text(pick(ativo, A.instancia)))}
          kanbans={kanbansDestino}
          etapas={etapas}
          notas={notas}
          usuarios={usuarios}
          onTransferir={() => setTransferenciaAberta(true)}
          painelAberto={painel}
          onTogglePainel={() => setPainel((v) => !v)}
          onVoltar={() => abrir(undefined)}
        />
      ) : (
        <div className="hidden flex-1 flex-col items-center justify-center gap-3 bg-background text-muted-foreground md:flex">
          <MessageSquare className="h-12 w-12" />
          <p>{id ? carregandoDetalhe ? "Conferindo acesso à conversa…" : erroDetalhe ? "Não foi possível confirmar o acesso à conversa." : "Conversa indisponível ou fora do seu acesso." : "Selecione uma conversa para começar."}</p>
        </div>
      )}

      {/* Coluna 3 */}
      {ativo && (painel || transferenciaAberta) && (
        <div className={painel ? "fixed inset-0 z-40 flex bg-card md:static md:z-auto" : "contents"}>
          <ContatoPainel
            atendimento={ativo}
            pessoa={(ativo["_pessoa"] as Row | undefined) ?? pessoasMap.get(text(pick(ativo, A.pessoa)))}
            usuarios={usuarios}
            participantes={participantes}
            etiquetas={etiquetas}
            vinculosEtiqueta={vincEt}
            kanbans={kanbans}
            etapas={etapas}
            kanbansDestino={kanbansDestino}
            instancia={instMap.get(text(pick(ativo, A.instancia)))}
            transferenciaAberta={transferenciaAberta}
            onTransferenciaChange={setTransferenciaAberta}
            somenteTransferencia={!painel}
            onFechar={() => setPainel(false)}
          />
        </div>
      )}
    </div>
  );
}
