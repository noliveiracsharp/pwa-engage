import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Cores de identificação dos cartões quando o indicador não tem um significado de alerta. */
export const CORES_INDICADOR = [
  "var(--foreground)", "var(--primary)", "var(--chart-2)", "var(--chart-1)", "var(--chart-4)", "var(--chart-5)", "var(--chart-3)", "var(--muted-foreground)",
] as const;
export const corIndicador = (i: number): string => CORES_INDICADOR[((i % CORES_INDICADOR.length) + CORES_INDICADOR.length) % CORES_INDICADOR.length] ?? "var(--primary)";

/** Cores com significado (farol): use só quando a cor comunica a situação do número. */
export const COR_SITUACAO = {
  neutro: "var(--muted-foreground)", destaque: "var(--primary)", verde: "var(--success)", amarelo: "var(--warning)", vermelho: "var(--destructive)",
} as const;

/**
 * Faixa de indicadores: no celular vira uma linha que desliza de lado (o próximo cartão aparece cortado, indicando que há mais);
 * a partir do tablet volta a ser a grade informada em className (ex.: "sm:grid-cols-2 lg:grid-cols-4").
 */
export function FaixaIndicadores({ rotulo, className, children }: { rotulo: string; className?: string; children: ReactNode }) {
  return (
    <div
      role="group"
      aria-label={rotulo}
      data-faixa-indicadores
      className={cn(
        "flex min-w-0 snap-x gap-3 overflow-x-auto overscroll-x-contain pb-1 *:min-w-44 *:max-w-[80vw] *:flex-1 *:shrink-0 *:snap-start",
        "sm:grid sm:overflow-visible sm:pb-0 sm:*:min-w-0 sm:*:max-w-none",
        "print:grid print:overflow-visible print:*:min-w-0 print:*:max-w-none",
        className,
      )}
    >
      {children}
    </div>
  );
}

type Props = {
  rotulo: string;
  valor: ReactNode;
  /** Texto pequeno ao lado do número (ex.: percentual). */
  detalhe?: ReactNode | undefined;
  sub?: ReactNode | undefined;
  cor?: string | undefined;
  icone?: ComponentType<{ className?: string }> | undefined;
  /** Pinta o número de vermelho; a cor nunca é o único sinal — mantenha o texto explicando. */
  alerta?: boolean | undefined;
  /** Fundo suave na cor do cartão, para chamar atenção. */
  destaque?: boolean | undefined;
  className?: string | undefined;
};

/** Cartão de indicador padrão: faixa colorida no topo, ponto da mesma cor, rótulo, número e observação. */
export function CartaoIndicador({ rotulo, valor, detalhe, sub, cor = COR_SITUACAO.neutro, icone: Icone, alerta, destaque, className }: Props) {
  return (
    <div
      className={cn("bg-card min-w-0 overflow-hidden rounded-lg border border-t-4 p-3 text-left [print-color-adjust:exact]", className)}
      style={{ borderTopColor: cor, ...(destaque ? { backgroundColor: `color-mix(in oklab, ${cor} 12%, var(--card))` } : {}) }}
    >
      <div className="text-muted-foreground flex min-w-0 items-start gap-2 text-xs font-medium">
        <span aria-hidden className="mt-1 size-2.5 shrink-0 rounded-full" style={{ backgroundColor: cor }} />
        <span className="line-clamp-2 min-w-0 break-words" title={rotulo}>{rotulo}</span>
        {Icone && <Icone aria-hidden className="ml-auto size-4 shrink-0 opacity-70" />}
      </div>
      <div className={cn("text-foreground mt-1 text-xl font-semibold break-words tabular-nums", alerta && "text-destructive")}>
        {valor}
        {detalhe ? <span className="text-muted-foreground ml-1.5 text-sm font-normal">{detalhe}</span> : null}
      </div>
      {sub ? <div className="text-muted-foreground mt-0.5 text-xs">{sub}</div> : null}
    </div>
  );
}
