import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { formatBRL } from "@/lib/orcamentos";
import type { EstornoCasado } from "@/lib/fatura-importacao";

export function EstornosFaturaAviso({ pares, linhas, somenteCasados, setSomenteCasados, onSelecionar }: {
  pares: EstornoCasado[];
  linhas: { marcado: boolean; jaLancado: boolean }[];
  somenteCasados: boolean;
  setSomenteCasados: (valor: boolean) => void;
  onSelecionar: (indices: number[], marcado: boolean) => void;
}) {
  if (!pares.length) return null;
  return (
          <section aria-label="Compras com estorno correspondente" className="border-warning/50 bg-warning/10 space-y-3 rounded-lg border p-3 text-sm">
            <p className="flex items-center gap-2 font-semibold"><Info aria-hidden="true" className="h-5 w-5 shrink-0" />Compra com estorno correspondente identificado</p>
            <p>Possível compra cancelada: as parcelas e o crédito se compensam nesta fatura. Nada foi desmarcado automaticamente. Confira antes de decidir.</p>
            {pares.map((p, n) => {
              const ids = [...p.compras, p.credito];
              const parteLancada = ids.some((i) => linhas[i]?.jaLancado);
              const selecionadas = ids.filter((i) => linhas[i]?.marcado).length;
              return <div key={p.credito} className="space-y-2 rounded-lg border border-warning/40 p-3">
                <p><strong>Par {n + 1} • {p.loja}</strong>: {p.compras.length} parcelas somam {formatBRL(p.valor)} e correspondem ao crédito de {formatBRL(p.valor)}. Efeito líquido: <strong>{formatBRL(0)}</strong>.</p>
                <p role="status">{selecionadas} de {ids.length} linhas marcadas.{selecionadas > 0 && selecionadas < ids.length && " Seleção parcial: o conjunto não terá efeito zero no lançamento."}</p>
                {parteLancada && <p>Há linhas já lançadas. Estes botões não excluem nem alteram contas existentes; confira-as antes de desmarcar as demais.</p>}
                <div className="grid gap-2 sm:flex sm:flex-wrap">
                  <Button type="button" variant="outline" className="min-h-11 h-auto whitespace-normal" disabled={parteLancada || selecionadas === 0} onClick={() => onSelecionar(ids, false)}>Desmarcar par {n + 1} ({ids.length} linhas)</Button>
                  <Button type="button" variant="outline" className="min-h-11 h-auto whitespace-normal" disabled={parteLancada || selecionadas === ids.length} onClick={() => onSelecionar(ids, true)}>Marcar par {n + 1} para histórico</Button>
                </div>
              </div>;
            })}
            <div className="flex items-center gap-3"><Switch id="imp-casados" checked={somenteCasados} onCheckedChange={setSomenteCasados} /><Label htmlFor="imp-casados">Mostrar somente as linhas com estorno correspondente</Label></div>
          </section>
  );
}
