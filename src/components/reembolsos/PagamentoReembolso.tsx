import { useState } from "react";
import { CalendarClock, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatBRL, formatDate } from "@/lib/orcamentos";
import { parcelasDoMes, proximaParcela, type ParcelaPagamento, type SituacaoPagamento } from "@/lib/reembolsos";
import { cn } from "@/lib/utils";

/** A situação vem sempre escrita; a cor só reforça. */
const SITUACAO: Record<SituacaoPagamento, { rotulo: string; cls: string }> = {
  previsto: { rotulo: "Previsão", cls: "bg-muted text-muted-foreground" },
  aberto: { rotulo: "A pagar", cls: "border border-border text-foreground" },
  atrasado: { rotulo: "Atrasado", cls: "bg-destructive text-destructive-foreground" },
  parcial: { rotulo: "Pago em parte", cls: "bg-warning text-warning-foreground" },
  pago: { rotulo: "Pago", cls: "bg-success text-success-foreground" },
};

function Selo({ p }: { p: ParcelaPagamento }) {
  const s = SITUACAO[p.situacao];
  return <span className={cn("rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", s.cls)}>{p.situacao === "pago" && p.pagoEm ? `Pago em ${formatDate(p.pagoEm)}` : s.rotulo}</span>;
}

/**
 * Quando o reembolso é pago: a parcela do mês filtrado (ou a próxima a pagar) e, se parcelado, todas as datas num popover.
 * `vazio` explica por que ainda não há data (aguardando aprovação, cartão corporativo...).
 */
export function PagamentoCelula({ parcelas, mes, vazio, descricao }: { parcelas: ParcelaPagamento[]; mes?: string | undefined; vazio: string; descricao: string }) {
  const [aberto, setAberto] = useState(false);
  const foco = (mes ? parcelasDoMes(parcelas, mes)[0] : undefined) ?? proximaParcela(parcelas);
  if (!foco) return <span className="text-muted-foreground text-xs">{vazio}</span>;
  return (
    <div className="min-w-36 space-y-1">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium tabular-nums">{formatDate(foco.vencimento)}</span>
        <Selo p={foco} />
      </p>
      {foco.total > 1 && (
        <Popover open={aberto} onOpenChange={setAberto}>
          <PopoverTrigger asChild>
            <Button type="button" variant="link" autoLock={false} className="text-primary h-auto min-h-8 gap-1 p-0 text-left text-xs font-normal whitespace-normal"
              aria-label={`Ver as ${foco.total} parcelas de ${descricao}`}>
              <span>Parcela {foco.n}/{foco.total} · {formatBRL(foco.valor)}</span><ChevronDown className="size-3.5 shrink-0" aria-hidden />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)] space-y-2 p-3">
            <p className="text-sm font-semibold">Parcelas do reembolso</p>
            <ul className="max-h-72 space-y-1 overflow-y-auto text-xs tabular-nums" aria-label={`Parcelas de ${descricao}`}>
              {parcelas.map((p) => (
                <li key={p.n} className={cn("grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-2 rounded px-1.5 py-1", p.n === foco.n && "bg-muted")}>
                  <span className="text-muted-foreground">{p.n}/{p.total}</span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5"><span>{formatDate(p.vencimento)}</span><Selo p={p} /></span>
                  <span className="font-medium">{formatBRL(p.valor)}</span>
                </li>
              ))}
            </ul>
            <p className="text-muted-foreground flex justify-between border-t pt-2 text-xs"><span>Total</span><span className="text-foreground font-semibold tabular-nums">{formatBRL(parcelas.reduce((s, p) => s + p.valor, 0))}</span></p>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

/** Faixa do filtro "Data de pagamento": quanto vence no mês escolhido, quanto já foi pago e quanto ainda é previsão. */
export function ResumoPagamentosMes({ rotuloMes, parcelas }: { rotuloMes: string; parcelas: ParcelaPagamento[] }) {
  const soma = (f: (p: ParcelaPagamento) => boolean) => parcelas.filter(f).reduce((s, p) => s + p.valor, 0);
  const total = soma(() => true), pago = soma((p) => p.situacao === "pago"), previsto = soma((p) => p.situacao === "previsto");
  return (
    <div role="status" className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2 rounded-lg border p-3 text-sm">
      <CalendarClock className="text-primary mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <p className="min-w-0">
        Pagamentos com vencimento em <b>{rotuloMes}</b>: <b className="tabular-nums">{formatBRL(total)}</b> em {parcelas.length} {parcelas.length === 1 ? "parcela" : "parcelas"}
        {pago > 0 && <> · <span className="tabular-nums">{formatBRL(pago)}</span> já pagos</>}
        {previsto > 0 && <> · <span className="tabular-nums">{formatBRL(previsto)}</span> ainda aguardando aprovação (previsão)</>}.
      </p>
    </div>
  );
}
