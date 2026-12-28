import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { pick, type Row } from "@/lib/row";
import { preservarRecuperacao, RECUPERACAO_KEY } from "@/lib/recuperacao-senha";
import { tabelaLeitura } from "@/lib/procedures-lista";
import { chaveEmpresaPadrao, empresaAoSair } from "@/lib/empresa-padrao";

const CTX_KEY = "atendeai.empresaContexto";
/** Mude este valor a cada atualização publicada: força novo login de todos. */
const APP_RELEASE = "2026-12-28-agentes-aba-64";
const RELEASE_KEY = "atendeai.release";

type AuthContextValue = {
  session: Session | null;
  user: User | null;
  usuario: Row | null;
  /** Empresa efetiva: para o Master, a escolhida no "Contexto da Empresa". */
  empresa: Row | null;
  /** Empresa original do usuário logado. */
  empresaOriginal: Row | null;
  escopoFinanceiro: boolean;
  isMaster: boolean;
  empresaContextoId: string | null;
  setEmpresaContexto: (id: string | null) => void;
  /** Empresa em que o Master começa ao entrar (estrela do topo), guardada neste navegador. */
  empresaPadraoId: string | null;
  setEmpresaPadrao: (id: string | null) => void;
  loading: boolean;
  signOut: () => Promise<void>;
  refreshUsuario: () => void;
};

const AuthContext = createContext<AuthContextValue>({
  session: null,
  user: null,
  usuario: null,
  empresa: null,
  empresaOriginal: null,
  escopoFinanceiro: false,
  isMaster: false,
  empresaContextoId: null,
  setEmpresaContexto: () => {},
  empresaPadraoId: null,
  setEmpresaPadrao: () => {},
  loading: true,
  signOut: async () => {},
  refreshUsuario: () => {},
});

/** Busca o cadastro do usuário logado. Lança erro em falha de rede (para não "perder" o usuário). */
export async function loadUsuario(user: User) {
  const byId = await tabelaLeitura("usuarios").eq("id", user.id).maybeSingle();
  if (byId.data) return byId.data as Row;
  if (user.email) {
    const byEmail = await tabelaLeitura("usuarios").eq("email", user.email).maybeSingle();
    if (byEmail.data) return byEmail.data as Row;
    if (byEmail.error && byId.error) throw byEmail.error;
  } else if (byId.error) throw byId.error;
  // Morador: a tabela não expõe o próprio cadastro; a RPC devolve só a linha do usuário logado.
  const proprio = await (supabase as any).rpc("meu_usuario");
  if (proprio.data && typeof proprio.data === "object") return proprio.data as Row;
  return null;
}
const USUARIO_CACHE = "atendeai.usuarioCache";

/** Master = perfil com ordem 0 (ou descrição contendo "Master"). */
export async function isPerfilMaster(perfilId: unknown): Promise<boolean> {
  if (perfilId === undefined || perfilId === null || String(perfilId) === "") return false;
  const { data } = await tabelaLeitura("perfil").eq("id", perfilId as never).maybeSingle();
  if (!data) return false;
  const p = data as Row;
  return Number(p["ordem"]) === 0 || /master/i.test(String(p["descricao"] ?? ""));
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [usuario, setUsuario] = useState<Row | null>(null);
  const [empresaOriginal, setEmpresaOriginal] = useState<Row | null>(null);
  const [isMaster, setIsMaster] = useState(false);
  const [ctxId, setCtxId] = useState<string | null>(null);
  const [ctxEmpresa, setCtxEmpresa] = useState<Row | null>(null);
  const [padraoId, setPadraoId] = useState<string | null>(null);
  const ultimoUid = useRef<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    setCtxId(localStorage.getItem(CTX_KEY));
    if (localStorage.getItem(RELEASE_KEY) !== APP_RELEASE && !preservarRecuperacao(window.location.pathname)) {
      localStorage.setItem(RELEASE_KEY, APP_RELEASE);
      void supabase.auth.getSession().then(async ({ data }) => {
        if (data.session) {
          await supabase.auth.signOut();
          window.location.replace((await import("@/lib/marca-publica")).urlLogin("motivo=atualizacao"));
        }
      });
    }
    let eventoSessao = false;
    let ativo = true;
    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      eventoSessao = true;
      if (!ativo) return;
      setSession(nextSession);
      if (nextSession?.user) ultimoUid.current = nextSession.user.id;
      // Ao sair, o próximo acesso começa na empresa padrão do usuário (se ele marcou uma).
      if (_event === "SIGNED_OUT" && ultimoUid.current) {
        const padrao = localStorage.getItem(chaveEmpresaPadrao(ultimoUid.current));
        const proxima = empresaAoSair(padrao, localStorage.getItem(CTX_KEY));
        if (padrao && proxima) { localStorage.setItem(CTX_KEY, proxima); setCtxId(proxima); }
      }
      if (_event === "SIGNED_IN" || _event === "SIGNED_OUT" || _event === "USER_UPDATED") {
        void import("@/lib/access").then((m) => m.clearAccessCache());
      }
      if (!nextSession) {
        queryClient.clear();
        sessionStorage.removeItem(RECUPERACAO_KEY);
        sessionStorage.removeItem(USUARIO_CACHE);
        setUsuario(null);
        setEmpresaOriginal(null);
        setIsMaster(false);
      }
    });
    supabase.auth.getSession().then(({ data }) => {
      if (!ativo) return;
      if (!eventoSessao) setSession(data.session);
      if (data.session?.user) ultimoUid.current = data.session.user.id;
      setLoading(false);
    });
    return () => { ativo = false; sub.subscription.unsubscribe(); };
  }, [queryClient]);

  const userId = session?.user?.id;
  useEffect(() => { setPadraoId(userId ? localStorage.getItem(chaveEmpresaPadrao(userId)) : null); }, [userId]);
  useEffect(() => {
    const user = session?.user;
    if (!user) return;
    let cancelled = false;
    // Restaura o último cadastro conhecido deste usuário enquanto recarrega.
    try {
      const c = JSON.parse(sessionStorage.getItem(USUARIO_CACHE) ?? "null") as { uid: string; u: Row; m: boolean } | null;
      if (c && c.uid === user.id) { setUsuario((prev) => prev ?? c.u); setIsMaster((prev) => prev || c.m); }
    } catch { /* ignore */ }
    (async () => {
      let u: Row | null = null;
      for (let tentativa = 0; tentativa < 4 && !cancelled; tentativa++) {
        try { u = await loadUsuario(user); break; }
        catch { await new Promise((r) => setTimeout(r, 1500 * (tentativa + 1))); }
      }
      if (cancelled || !u) return; // falha temporária: mantém o usuário atual em vez de zerar
      try {
        setUsuario(u);
        const master = await isPerfilMaster(pick(u, ["perfil_id", "id_perfil"]));
        if (!cancelled) {
          setIsMaster(master);
          sessionStorage.setItem(USUARIO_CACHE, JSON.stringify({ uid: user.id, u, m: master }));
        }
        const empresaId = pick<string | number>(u, ["empresa_id", "id_empresa", "empresaid"]);
        if (empresaId !== undefined) {
          const { data } = await tabelaLeitura("empresas").eq("id", empresaId).maybeSingle();
          if (!cancelled) setEmpresaOriginal((data as Row) ?? null);
        } else {
          const { data } = await tabelaLeitura("empresas").limit(1).maybeSingle();
          if (!cancelled) setEmpresaOriginal((data as Row) ?? null);
        }
      } catch {
        /* schema tolerante: segue sem dados complementares */
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, version]);

  useEffect(() => {
    if (!isMaster || !ctxId) {
      setCtxEmpresa(null);
      return;
    }
    let cancelled = false;
    // Ao trocar de empresa limpa na hora; ao só recarregar a mesma (cadastro salvo), mantém até chegar o novo.
    setCtxEmpresa((prev) => (prev && String(prev["id"] ?? "") === ctxId ? prev : null));
    void (async () => {
      const { data, error } = await (supabase as any).rpc("fn_master_empresa_contexto", { p_empresa: ctxId });
      if (!cancelled) setCtxEmpresa(error ? null : (data as Row) ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [isMaster, ctxId, version]);

  const setEmpresaContexto = useCallback((id: string | null) => {
    setCtxId(id);
    if (id) localStorage.setItem(CTX_KEY, id);
    else localStorage.removeItem(CTX_KEY);
  }, []);

  const setEmpresaPadrao = useCallback((id: string | null) => {
    if (!userId) return;
    setPadraoId(id);
    if (id) localStorage.setItem(chaveEmpresaPadrao(userId), id);
    else localStorage.removeItem(chaveEmpresaPadrao(userId));
  }, [userId]);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      usuario,
      empresa: (isMaster && ctxEmpresa) || empresaOriginal,
      empresaOriginal,
      escopoFinanceiro: false,
      isMaster,
      empresaContextoId: isMaster ? ctxId : null,
      setEmpresaContexto,
      empresaPadraoId: isMaster ? padraoId : null,
      setEmpresaPadrao,
      refreshUsuario: () => setVersion((v) => v + 1),
      loading,
      signOut: async () => {
        await supabase.auth.signOut();
      },
    }),
    [session, usuario, empresaOriginal, isMaster, ctxEmpresa, ctxId, setEmpresaContexto, padraoId, setEmpresaPadrao, loading],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

/**
 * Empresa aberta na ficha (Master): as telas de equipe dentro dela leem e gravam nessa empresa,
 * exatamente como se ela estivesse escolhida no topo, sem trocar a empresa do restante do sistema.
 */
export function AuthEscopoEmpresa({ empresa, children }: { empresa: Row; children: ReactNode }) {
  const auth = useAuth();
  const id = String(pick<string | number>(empresa, ["id"]) ?? "");
  const value = useMemo(
    () => (auth.isMaster && id ? { ...auth, empresa, empresaContextoId: id } : auth),
    [auth, empresa, id],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Contexto local: não altera login, perfil nem a empresa global do ERP. */
export function AuthEscopoFinanceiro({ empresa, children }: { empresa: Row; children: ReactNode }) {
  const auth = useAuth();
  const value = useMemo(() => ({ ...auth, empresa, escopoFinanceiro: true }), [auth, empresa]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
