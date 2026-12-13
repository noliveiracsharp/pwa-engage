import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Landmark, Loader2, RefreshCw, Wallet } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { chamarBanco } from "@/lib/banco-api";
import { rowId, text, useTableRows } from "@/lib/crud";
import { formatBRL } from "@/lib/orcamentos";
import { contasDaEmpresa, saldoConsultado, somarSaldos } from "@/lib/saldos-bancarios";
import type { Row } from "@/lib/row";
import { cn } from "@/lib/utils";
import { haQuanto } from "./SaldoExtrato";

export function SaldosBancarios() {
  const { empresa } = useAuth();
  const empresaId = empresa ? text(rowId(empresa)) : "";
  const qc = useQueryClient();
  const { data = [], isLoading, isError, refetch } = useTableRows("financeiro_contas_bancarias", !!empresaId);
  const contas = contasDaEmpresa(data, empresaId);
  const integradas = contas.filter((c) => c["ativo"] !== false && c["api_ativo"] === true && !!c["provedor_api"]);
  const soma = somarSaldos(contas);
  const [ocupadas, setOcupadas] = useState<string[]>([]);
  const [falhas, setFalhas] = useState<Record<string, string>>({});
  const emAndamento = useRef(new Set<string>());

  const atualizar = async (lista: Row[]) => {
    const alvos = lista.filter((c) => !emAndamento.current.has(text(rowId(c))));
    if (!alvos.length) return;
    for (const c of alvos) emAndamento.current.add(text(rowId(c)));
    setOcupadas([...emAndamento.current]);
    await Promise.all(alvos.map(async (conta) => {
      const id = text(rowId(conta));
      try {
        await chamarBanco("saldo", { conta_id: id });
        setFalhas((prev) => { const next = { ...prev }; delete next[id]; return next; });
      } catch (e) {
        const mensagem = e instanceof Error ? e.message : "Não foi possível atualizar o saldo.";
        setFalhas((prev) => ({ ...prev, [id]: mensagem }));
        toast.error(`${text(conta["descricao"])}: ${mensagem}`);
      } finally {
        emAndamento.current.delete(id);
        setOcupadas([...emAndamento.current]);
      }
    }));
    await qc.invalidateQueries({ queryKey: ["table", "financeiro_contas_bancarias"] });
  };

  if (isLoading) return <p className="text-muted-foreground text-xs" role="status">Carregando saldos bancários…</p>;
  if (isError) return <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-destructive">Não foi possível carregar os saldos.</span><Button size="sm" variant="outline" onClick={() => void refetch()}>Tentar novamente</Button></div>;
  if (!contas.length) return null;
  const unica = contas.length === 1 ? contas[0] : undefined;
  const valorChip = unica ? saldoConsultado(unica) : soma.total;
  const rotuloChip = unica ? text(unica["descricao"]) || "Conta bancária" : soma.pendentes ? "Bancos (parcial)" : "Saldo dos bancos";
  const ocupado = ocupadas.length > 0;
  const comFalha = Object.keys(falhas).length > 0;
  return (
    <section aria-label="Saldos bancários" className="flex min-w-0 justify-end">
      <div className={cn("bg-card grid min-w-0 max-w-full grid-cols-[minmax(0,1fr)_auto] items-center rounded-full border shadow-xs", comFalha && "border-destructive/50")}>
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="hover:bg-muted/60 flex min-w-0 items-center gap-2 rounded-l-full py-1.5 pr-2 pl-3 text-left text-sm transition-colors" aria-label={`Ver saldos bancários: ${rotuloChip}`}>
              <Landmark className="text-muted-foreground h-4 w-4 shrink-0" />
              <span className="text-muted-foreground min-w-0 truncate text-xs">{rotuloChip}</span>
              <span className={cn("shrink-0 font-semibold tabular-nums", (valorChip ?? 0) < 0 && "text-destructive")}>{valorChip === null ? "—" : formatBRL(valorChip)}</span>
              <ChevronDown className="text-muted-foreground h-3.5 w-3.5 shrink-0" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[calc(100vw-2rem)] max-w-sm p-0">
            <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
              <p className="flex items-center gap-2 text-xs font-semibold"><Wallet className="h-4 w-4" />Saldos bancários</p>
              {!!integradas.length && <Button size="sm" variant="ghost" className="h-7" disabled={ocupado} onClick={() => void atualizar(integradas)}>
                {ocupado ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}Atualizar todos
              </Button>}
            </div>
            <ul className="max-h-[60vh] divide-y overflow-y-auto">
              {contas.map((c) => {
                const id = text(rowId(c));
                const saldo = saldoConsultado(c);
                const podeConsultar = integradas.some((i) => text(rowId(i)) === id);
                return <li key={id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold">{text(c["descricao"]) || "Conta bancária"}{c["ativo"] === false ? " • Inativa" : ""}</p>
                    <p className={cn("font-semibold tabular-nums", (saldo ?? 0) < 0 && "text-destructive")}>{saldo === null ? "—" : formatBRL(saldo)}</p>
                    <p className="text-muted-foreground text-[11px]">{saldo === null ? "Saldo não consultado" : haQuanto(c["saldo_consultado_em"])}{!podeConsultar ? " • Sem integração ativa" : ""}</p>
                    {falhas[id] && <p role="status" className="text-destructive text-[11px]">Atualização falhou; última consulta preservada.</p>}
                  </div>
                  {podeConsultar && <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label={`Atualizar saldo de ${text(c["descricao"])}`} title="Atualizar saldo" disabled={ocupadas.includes(id)} onClick={() => void atualizar([c])}>
                    {ocupadas.includes(id) ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  </Button>}
                </li>;
              })}
            </ul>
            {contas.length > 1 && <div className="bg-primary/5 flex items-center justify-between gap-2 border-t px-3 py-2 text-sm">
              <span className="text-primary text-xs font-semibold">{soma.pendentes ? "Total parcial" : "Total"} · {soma.consultadas} de {contas.length}</span>
              <span className={cn("font-bold tabular-nums", (soma.total ?? 0) < 0 && "text-destructive")}>{soma.total === null ? "—" : formatBRL(soma.total)}</span>
            </div>}
          </PopoverContent>
        </Popover>
        {!!integradas.length && <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0 rounded-r-full rounded-l-none border-l" aria-label="Atualizar saldos" title="Atualizar saldos" disabled={ocupado} onClick={() => void atualizar(integradas)}>
          {ocupado ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
        </Button>}
      </div>
    </section>
  );
}
