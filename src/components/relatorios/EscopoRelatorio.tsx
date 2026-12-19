import type { ReactNode } from "react";
import { Info, Lock } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useMeuEscopo } from "@/lib/escopo-usuario";
import { AVISO_MINHAS_OFERTAS, AVISO_SO_GESTAO } from "@/lib/relatorios-escopo";

/** Escopo do usuário nos relatórios; `carregando` cobre também a sessão ainda sendo lida. */
export function useEscopoRelatorios() {
  const { loading } = useAuth();
  const e = useMeuEscopo();
  return { gestor: e.gestor, usuarioId: e.usuarioId, carregando: loading || e.carregando };
}

/** Faixa informativa para quem vê só as próprias Ofertas. */
export function AvisoMinhasOfertas({ texto = AVISO_MINHAS_OFERTAS }: { texto?: string }) {
  return (
    <p role="note" className="flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground print:hidden">
      <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{texto}</span>
    </p>
  );
}

/**
 * Relatórios da empresa inteira: só renderiza (e só consulta) para perfis de gestão.
 * Enquanto o escopo não chega, nada é buscado.
 */
export function SomenteGestao({ titulo, children }: { titulo: string; children: ReactNode }) {
  const { gestor, carregando } = useEscopoRelatorios();
  if (carregando) return <p role="status" className="text-sm text-muted-foreground">Conferindo acesso…</p>;
  if (gestor) return <>{children}</>;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold text-foreground">{titulo}</h1>
      <div role="note" className="flex max-w-2xl items-start gap-3 rounded-lg border border-border bg-card p-4">
        <Lock className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <p className="font-medium text-foreground">Disponível para perfis de gestão</p>
          <p className="text-sm text-muted-foreground">{AVISO_SO_GESTAO}</p>
        </div>
      </div>
    </div>
  );
}
