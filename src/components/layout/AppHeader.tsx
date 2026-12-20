import { consultaPorProcedure } from "@/lib/consulta-rpc";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { HelpCircle, LogOut, Menu, Moon, RotateCw, Sun, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { normalizarIdioma, useIdioma } from "@/lib/i18n";
import { useAuth } from "@/hooks/useAuth";
import { useTheme } from "@/components/theme-provider";
import { supabase } from "@/integrations/supabase/client";
import { pick } from "@/lib/row";
import { useTableRows, rowId } from "@/lib/crud";
import { ArrowLeftRight } from "lucide-react";
import { toast } from "sonner";
import { EmpresaContextoSeletor, rotuloEmpresaPadrao } from "@/components/layout/EmpresaContextoSeletor";
import { alternarEmpresaPadrao } from "@/lib/empresa-padrao";
import { lerAmbiente, useAmbientes } from "@/hooks/useAmbientes";
import { emModoUnidade, rotuloCargo } from "@/lib/ambientes";
import { useEffect, useRef, useState } from "react";
import { MeusDadosSheet } from "@/components/perfil/MeusDadosSheet";
import { VersaoMenuItem } from "@/components/layout/VersaoSistema";
import { useEmpresaAtiva } from "@/hooks/useEmpresaAtiva";
import { AvisosButton } from "@/components/layout/AvisosButton";
import { CentralAjuda } from "@/components/ajuda/CentralAjuda";
import { BuscaFuncoes } from "@/components/layout/BuscaFuncoes";
import { slugLembrado } from "@/lib/marca-publica";
import { Star } from "lucide-react";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { useCondSeletor } from "@/components/condominios/cond-seletor";
import { cn } from "@/lib/utils";
import { SemaforoConexao } from "@/components/layout/Conexao";
import { confirmarSaida } from "./confirmar-saida";

export function AppHeader({ onToggleSidebar }: { onToggleSidebar: () => void }) {
  const { usuario, empresa, user, isMaster, empresaContextoId, setEmpresaContexto, empresaPadraoId, setEmpresaPadrao } = useAuth();
  const { data: empresas = [] } = useTableRows("empresas", isMaster);
  const ativas = empresas.filter((e) => e["status"] !== false && e["ativo"] !== false);
  const opcoesEmpresa = ativas.map((e) => ({ id: String(rowId(e)), nome: pick<string>(e, ["nome_fantasia", "nome", "razao_social"], "Empresa") ?? "Empresa" }));
  const empresaAtualId = empresaContextoId ?? String(empresa ? rowId(empresa) ?? "" : "");
  const alternarPadrao = (id: string) => {
    const novo = alternarEmpresaPadrao(empresaPadraoId, id);
    setEmpresaPadrao(novo);
    toast.success(novo ? "Empresa padrão definida. O sistema abrirá nela ao entrar." : "Empresa padrão removida.");
  };
  const { theme, toggleTheme } = useTheme();
  const { t, setIdioma: aplicarIdioma } = useIdioma();
  const idiomaPerfil = pick<string>(usuario, ["idioma"]);
  const idiomaUsuario = useRef<string | null>(null);
  useEffect(() => {
    if (!user) { idiomaUsuario.current = null; return; }
    if (!usuario || idiomaUsuario.current === user.id) return;
    idiomaUsuario.current = user.id;
    const salvo = localStorage.getItem(`atendeai-idioma.${user.id}`);
    if (salvo || idiomaPerfil) aplicarIdioma(normalizarIdioma(salvo ?? idiomaPerfil));
  }, [user, usuario, idiomaPerfil, aplicarIdioma]);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [meusDados, setMeusDados] = useState(false);
  const { data: ambientes } = useAmbientes();
  const [recarregando, setRecarregando] = useState(false);
  const modoUnidade = emModoUnidade(lerAmbiente());
  const rotaAtual = useRouterState({ select: (st) => st.location.pathname });
  // Acesso direto do condomínio: o hambúrguer controla o menu do condomínio; na administradora, o menu principal.
  const menuCondominio = modoUnidade; void rotaAtual;
  const condSel = useCondSeletor();
  const ambAtual = modoUnidade ? ambientes?.find((a) => a.id === lerAmbiente()) : undefined;

  const ativa = useEmpresaAtiva();
  const nome = pick<string>(usuario, ["nome", "nome_completo", "usuario_nome"], user?.email ?? "Usuário");
  const foto = pick<string>(usuario, ["foto", "avatar", "avatar_url", "imagem"]);
  const perfilId = pick<string | number>(usuario, ["perfil_id", "id_perfil"]);
  const { data: perfilNome } = useQuery({
    queryKey: ["perfil-nome", String(perfilId ?? "")],
    enabled: perfilId !== undefined && perfilId !== null && String(perfilId) !== "",
    queryFn: async () => {
      const { data } = await consultaPorProcedure(supabase, "perfil", () => supabase.from("perfil")).select("descricao").eq("id", perfilId as never).maybeSingle();
      return String((data as { descricao?: string } | null)?.descricao ?? "");
    },
  });
  const cargoExibido = ambAtual && ambAtual.tipo === "unidade" ? rotuloCargo(ambAtual.vinculo) : perfilNome;
  const iniciais = (nome ?? "U").slice(0, 2).toUpperCase();

  async function handleSignOut() {
    await confirmarSaida(async () => {
      await queryClient.cancelQueries();
      queryClient.clear();
      await supabase.auth.signOut();
      const s = slugLembrado();
      navigate({ to: "/login", search: (s ? { e: s } : {}) as never, replace: true });
    });
  }

  return (
    <header className="flex h-16 w-full shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border bg-card px-2 sm:gap-3 sm:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
        <Button variant="ghost" size="icon" className="size-11 shrink-0 sm:size-10" onClick={() => (menuCondominio ? window.dispatchEvent(new Event("cond-menu-toggle")) : onToggleSidebar())} aria-label="Abrir menu">
          <Menu className="size-6 sm:size-5" />
        </Button>
        {condSel && (!modoUnidade || condSel.opcoes.length > 1) ? (
          <div className="flex min-w-0 flex-1 items-center gap-1 sm:flex-none">
            <div className="min-w-0 flex-1 sm:w-72 sm:flex-none">
              <SearchSelect value={condSel.valor} onChange={condSel.onChange} options={condSel.opcoes} placeholder="Selecione o condomínio" emptyText="Nenhum condomínio." />
            </div>
            <Button size="icon" variant="ghost" className="shrink-0 max-sm:hidden" disabled={!condSel.valor} aria-label={condSel.valor && condSel.padrao === condSel.valor ? "Remover condomínio padrão" : "Definir como condomínio padrão"} title={condSel.valor && condSel.padrao === condSel.valor ? "Remover condomínio padrão" : "Definir como condomínio padrão"} onClick={() => condSel.onPadrao(condSel.valor)}>
              <Star className={cn("size-4", condSel.valor && condSel.padrao === condSel.valor ? "fill-warning text-warning" : "text-muted-foreground")} />
            </Button>
          </div>
        ) : (
          <span className="truncate text-lg font-bold tracking-tight text-foreground">{ativa.titulo}</span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <BuscaFuncoes />
        {isMaster && !modoUnidade && (
          <EmpresaContextoSeletor
            empresas={opcoesEmpresa}
            valor={empresaAtualId}
            padrao={empresaPadraoId}
            onChange={(v) => {
              setEmpresaContexto(v);
              queryClient.invalidateQueries();
            }}
            onPadrao={alternarPadrao}
          />
        )}
        <Button
          variant="ghost"
          size="icon"
          className="hidden sm:inline-flex"
          aria-label="Recarregar aplicação"
          title="Recarregar aplicação (Ctrl+F5)"
          disabled={recarregando}
          onClick={async () => {
            setRecarregando(true);
            try {
              queryClient.clear();
              if ("caches" in window) {
                const nomes = await caches.keys();
                await Promise.allSettled(nomes.map((n) => caches.delete(n)));
              }
              if ("serviceWorker" in navigator) {
                const regs = await navigator.serviceWorker.getRegistrations();
                await Promise.allSettled(regs.map((r) => r.update()));
              }
            } finally {
              const url = new URL(window.location.href);
              url.searchParams.set("_r", String(Date.now()));
              window.location.replace(url.toString());
            }
          }}
        >
          <RotateCw className={`h-5 w-5 ${recarregando ? "animate-spin" : ""}`} />
        </Button>
        <CentralAjuda />
        {!modoUnidade && <div className="hidden sm:block"><AvisosButton /></div>}
        <SemaforoConexao />
        <Button variant="ghost" size="icon" className="hidden sm:inline-flex" onClick={toggleTheme} aria-label="Alternar tema">
          {theme === "dark" ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button aria-label="Menu do usuário" className="flex size-11 items-center justify-center rounded-full outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring">
              <Avatar className="size-10 sm:size-9">
                {foto && <AvatarImage src={foto} alt={nome} />}
                <AvatarFallback>{iniciais}</AvatarFallback>
              </Avatar>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel className="flex flex-col">
              <span className="truncate">{nome}</span>
              {cargoExibido && <span className="truncate text-xs font-normal text-muted-foreground">{cargoExibido}</span>}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setMeusDados(true)}>
              <User className="mr-2 h-4 w-4" /> {t("menu.meusDados")}
            </DropdownMenuItem>
            {(ambientes?.length ?? 0) > 1 && (
              <DropdownMenuItem onSelect={() => navigate({ to: "/acesso" })}>
                <ArrowLeftRight className="mr-2 h-4 w-4" /> Trocar acesso
              </DropdownMenuItem>
            )}
            {isMaster && !modoUnidade && empresaAtualId && (
              <DropdownMenuItem className="lg:hidden" onSelect={() => alternarPadrao(empresaAtualId)}>
                <Star className={cn("mr-2 h-4 w-4 shrink-0", empresaPadraoId === empresaAtualId && "fill-warning text-warning")} />
                <span className="min-w-0">{rotuloEmpresaPadrao(empresaAtualId, empresaPadraoId, opcoesEmpresa.find((e) => e.id === empresaPadraoId)?.nome)}</span>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem className="sm:hidden" onSelect={() => window.dispatchEvent(new Event("abrir-ajuda"))}>
              <HelpCircle className="mr-2 h-4 w-4" /> Ajuda e suporte
            </DropdownMenuItem>
            <DropdownMenuItem className="sm:hidden" onSelect={() => { queryClient.clear(); const u = new URL(window.location.href); u.searchParams.set("_r", String(Date.now())); window.location.replace(u.toString()); }}>
              <RotateCw className="mr-2 h-4 w-4" /> Recarregar aplicação
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={handleSignOut}>
              <LogOut className="mr-2 h-4 w-4" /> {t("acao.sair")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <VersaoMenuItem />
          </DropdownMenuContent>
        </DropdownMenu>
        <MeusDadosSheet open={meusDados} onOpenChange={setMeusDados} />
      </div>
    </header>
  );
}
