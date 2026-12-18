import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Briefcase, FolderOpen, Users, Building2, LayoutDashboard, Megaphone, ParkingSquare, Shuffle, Vote, BellRing, PackageSearch, Trees, KeyRound, MapPinned, HardHat, PawPrint, Images, Menu, X, Gavel, Wrench, MessageSquareText, ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { usePagePermissions } from "@/hooks/usePagePermissions";
import { useTableRows } from "@/lib/crud";
import { cn } from "@/lib/utils";
import { ChatInterno } from "@/components/chat-interno/ChatInterno";
import { VersaoSidebar } from "@/components/layout/NovidadesDialog";

type P = { canRead: boolean; canCreate: boolean; canUpdate: boolean; canDelete: boolean };
export type Secao = P & { key: string; label: string; icon: LucideIcon };

const DEF = [
  { key: "meu", label: "Meu Condomínio", path: "/condominios/meu", icon: MapPinned },
  { key: "unidades", label: "Estrutura & Unidades", path: "/condominios/unidades", icon: Building2 },
  { key: "vagas", label: "Garagem & Vagas", path: "/condominios/vagas", icon: ParkingSquare },
  { key: "sorteio", label: "Sorteio de Vagas", path: "/condominios/sorteio", icon: Shuffle },
  { key: "equipe", label: "Equipe & Diretoria", path: "/condominios/equipe", icon: Users },
  { key: "gestao", label: "Gestão & Terceiros", path: "/condominios/gestao", icon: Briefcase },
  { key: "documentos", label: "Documentos", path: "/condominios/documentos", icon: FolderOpen },
  { key: "avisos", label: "Avisos & Comunicados", path: "/condominios/avisos", icon: Megaphone },
  { key: "enquetes", label: "Enquetes & Pesquisas", path: "/condominios/enquetes", icon: Vote },
  { key: "interfone", label: "Interfone Virtual", path: "/condominios/interfone", icon: BellRing },
  { key: "achados", label: "Achados & Perdidos", path: "/condominios/achados", icon: PackageSearch },
  { key: "espacos", label: "Espaços & Reservas", path: "/condominios/espacos", icon: Trees },
  { key: "chaves", label: "Chaves", path: "/condominios/chaves", icon: KeyRound },
  { key: "obras", label: "Obras", path: "/condominios/obras", icon: HardHat },
  { key: "pets", label: "Pets", path: "/condominios/pets", icon: PawPrint },
  { key: "galeria", label: "Galeria de Fotos", path: "/condominios/galeria", icon: Images },
  { key: "manutencoes", label: "Manutenções & Patrimônio", path: "/condominios/manutencoes", icon: Wrench },
  { key: "assembleias", label: "Assembleias", path: "/condominios/assembleias", icon: Gavel },
  { key: "atendimentos", label: "Atendimentos & Ocorrências", path: "/condominios/atendimentos", icon: MessageSquareText },
  { key: "terceirizados", label: "Terceirizados", path: "/condominios/terceirizados", icon: HardHat },
] as const;

/**
 * Seções do menu lateral, cada uma liberada pela sua função filha em Perfis.
 * Enquanto a função filha não existir no banco, herda as permissões da página.
 */
export function useSecoesCondominio(pagina: P): Secao[] {
  const { data: funcoes = [] } = useTableRows("funcoes");
  const mc = usePagePermissions(DEF[0].path);
  const u = usePagePermissions(DEF[1].path);
  const v = usePagePermissions(DEF[2].path);
  const s = usePagePermissions(DEF[3].path);
  const e = usePagePermissions(DEF[4].path);
  const g = usePagePermissions(DEF[5].path);
  const dc = usePagePermissions(DEF[6].path);
  const av = usePagePermissions(DEF[7].path);
  const eq = usePagePermissions(DEF[8].path);
  const it = usePagePermissions(DEF[9].path);
  const ap = usePagePermissions(DEF[10].path);
  const es = usePagePermissions(DEF[11].path);
  const ch = usePagePermissions(DEF[12].path);
  const ob = usePagePermissions(DEF[13].path);
  const pt = usePagePermissions(DEF[14].path);
  const ga = usePagePermissions(DEF[15].path);
  const mn = usePagePermissions(DEF[16].path);
  const asb = usePagePermissions(DEF[17].path);
  const atd = usePagePermissions(DEF[18].path);
  const tc = usePagePermissions(DEF[19].path);
  return useMemo(() => {
    const existe = (path: string) => funcoes.some((f) => String(f["path"] ?? "") === path);
    const painel: Secao = { key: "painel", label: "Painel", icon: LayoutDashboard, canRead: pagina.canRead, canCreate: false, canUpdate: pagina.canUpdate, canDelete: false };
    // Ordem: a definida em Funções; empate ou sem cadastro → ordem alfabética. Painel sempre primeiro.
    const ordemDe = (path: string) => {
      const f = funcoes.find((x) => String(x["path"] ?? "") === path);
      const n = Number(f?.["ordem"]);
      return f && Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
    };
    const itens = DEF.map((d, i) => {
      const p = existe(d.path) ? [mc, u, v, s, e, g, dc, av, eq, it, ap, es, ch, ob, pt, ga, mn, asb, atd, tc][i] ?? pagina : pagina;
      return { ordem: ordemDe(d.path), secao: { key: d.key, label: d.label, icon: d.icon, canRead: p.canRead, canCreate: p.canCreate, canUpdate: p.canUpdate, canDelete: p.canDelete } as Secao };
    }).sort((a, b) => a.ordem - b.ordem || a.secao.label.localeCompare(b.secao.label, "pt-BR")).map((x) => x.secao);
    return [painel, ...itens].filter((x) => x.canRead);
  }, [funcoes, mc, u, v, s, e, g, dc, av, eq, it, ap, es, ch, ob, pt, ga, mn, asb, atd, tc, pagina]);
}

export function CondominiosSidebar({ secoes, ativa, onChange, topo, direto, chatCondominioId, badges, condominio }: { condominio?: string | undefined; badges?: Record<string, number> | undefined; chatCondominioId?: string | undefined; secoes: Secao[]; ativa: string; onChange: (k: string) => void; topo?: ReactNode; direto?: { nome: string; logo?: string | null; cargo?: string | null } | undefined }) {
  const [aberto, setAberto] = useState(false);
  // Sempre inicia fechado; o hambúrguer do cabeçalho abre/fecha este menu.
  useEffect(() => {
    const alternar = () => setAberto((v) => !v);
    window.addEventListener("cond-menu-toggle", alternar);
    return () => window.removeEventListener("cond-menu-toggle", alternar);
  }, []);
  // Celular: gaveta lateral. Esc fecha; clicar num item fecha.
  const ehMobile = () => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
  useEffect(() => {
    if (!aberto) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && ehMobile()) setAberto(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [aberto]);
  const atual = secoes.find((x) => x.key === ativa);
  return (
    <TooltipProvider delayDuration={100}>
    {!direto && (
      <button type="button" onClick={() => setAberto(true)} aria-label="Abrir menu do condomínio" className="flex min-h-11 w-full min-w-0 items-center gap-2 border-b border-sidebar-border bg-sidebar px-4 py-2.5 text-left text-sm font-medium text-sidebar-foreground md:hidden">
        <Menu className="size-4 shrink-0" /> {atual ? <><atual.icon className="size-4 shrink-0" /> <span className="truncate">{atual.label}</span></> : "Menu"}
        {condominio && <span className="ml-auto max-w-[45%] shrink-0 truncate text-xs font-normal opacity-75">{condominio}</span>}
      </button>
    )}
    {aberto && <div aria-hidden className="fixed inset-0 z-[89] bg-background/70 backdrop-blur-sm md:hidden" onClick={() => setAberto(false)} />}
    <aside
      aria-label="Menu de condomínios"
      className={cn(
        "fixed inset-y-0 left-0 z-[90] flex w-72 max-w-[85vw] shrink-0 flex-col overflow-y-auto border-r border-sidebar-border bg-sidebar text-sidebar-foreground shadow-xl transition-[transform,width] duration-200 md:sticky md:top-0 md:z-auto md:h-[calc(100dvh-4rem)] md:max-w-none md:translate-x-0 md:overflow-hidden md:shadow-none",
        aberto ? "translate-x-0 md:w-60" : "-translate-x-full md:w-16",
      )}
    >
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex justify-end px-2 pt-2 md:hidden">
          <Button size="icon" variant="ghost" className="size-8 text-sidebar-foreground" onClick={() => setAberto(false)} aria-label="Fechar menu"><X className="size-4" /></Button>
        </div>
        {direto && !aberto && <div className="h-2" />}
        {direto ? (
          aberto ? (
            <div className="mx-3 mb-3 mt-3 flex flex-col items-center gap-1 border-b border-sidebar-border pb-3 text-center">
              {direto.logo ? (
                <img src={direto.logo} alt={direto.nome} className="h-10 w-auto max-w-full object-contain" />
              ) : (
                <>
                  <span className="flex size-10 items-center justify-center rounded-full bg-sidebar-primary text-sm font-bold text-sidebar-primary-foreground">
                    {direto.nome.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase()}
                  </span>
                  <span className="line-clamp-2 text-sm font-bold">{direto.nome}</span>
                </>
              )}
            </div>
          ) : null
        ) : (
          <div className={cn("hidden px-2 pt-2 md:flex", aberto ? "justify-end" : "justify-center")}>
            <Button size="icon" variant="ghost" className="size-8 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground" onClick={() => setAberto((v) => !v)} aria-label={aberto ? "Recolher menu do condomínio" : "Expandir menu do condomínio"} aria-expanded={aberto} title={aberto ? "Recolher menu" : "Expandir menu"}>
              {aberto ? <ChevronLeft className="size-4" /> : <ChevronRight className="size-4" />}
            </Button>
          </div>
        )}
        {aberto && topo && !direto && <div className="px-3 pb-3 text-foreground">{topo}</div>}
        <nav className={cn("flex min-h-0 flex-col gap-0.5 pb-3 md:flex-1 md:overflow-y-auto", aberto ? "px-3" : "hidden md:flex md:px-2")}>
          {secoes.map((x) => {
            const ativo = ativa === x.key;
            const nBadge = badges?.[x.key] ?? 0;
            const btn = (
              <button
                key={x.key}
                type="button"
                aria-label={nBadge ? `${x.label} — ${nBadge} ao vivo` : x.label}
                aria-current={ativo ? "page" : undefined}
                onClick={() => { onChange(x.key); if (ehMobile()) setAberto(false); }}
                className={cn(
                  "flex w-full items-center gap-3 py-2.5 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                  aberto ? "rounded-lg px-3" : "justify-center rounded-lg px-0",
                  ativo ? "bg-sidebar-primary font-semibold text-sidebar-primary-foreground hover:bg-sidebar-primary" : "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                )}
              >
                <span className="relative shrink-0">
                  <x.icon className={cn(aberto ? "size-4" : "size-5")} />
                  {nBadge > 0 && !aberto && <span className="absolute -right-1.5 -top-1.5 flex size-2.5" aria-hidden><span className="absolute inline-flex size-full animate-ping rounded-full bg-destructive opacity-75" /><span className="relative inline-flex size-2.5 rounded-full bg-destructive ring-2 ring-sidebar" /></span>}
                </span>
                {aberto && <span className="flex-1 truncate">{x.label}</span>}
                {aberto && nBadge > 0 && <span className="ml-auto min-w-5 rounded-full bg-destructive px-1.5 text-center text-xs font-bold text-destructive-foreground">{nBadge}</span>}
              </button>
            );
            if (aberto) return btn;
            return (
              <Tooltip key={x.key}>
                <TooltipTrigger asChild>{btn}</TooltipTrigger>
                <TooltipContent side="right">{x.label}</TooltipContent>
              </Tooltip>
            );
          })}
        </nav>
      </div>
      {/* Só quando este é o menu único (morador/síndico no acesso direto): o menu da empresa, que já tem chat e versão, fica oculto. */}
      {chatCondominioId && (
        <div className="hidden shrink-0 flex-col gap-1 border-t border-sidebar-border p-2 md:flex">
          <ChatInterno sidebarOpen={aberto} condominioId={chatCondominioId} />
          <VersaoSidebar open={aberto} />
        </div>
      )}
    </aside>
    </TooltipProvider>
  );
}
