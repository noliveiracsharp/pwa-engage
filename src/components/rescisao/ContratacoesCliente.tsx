import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { formatBRL } from "@/lib/orcamentos";
import type { Contratacao } from "@/lib/rescisao";

export const chaveContrato = (c: Contratacao) => c.oferta_id || "legado";

/** Histórico compartilhado entre a equipe e o link tokenizado do síndico. */
export function ContratacoesCliente({ contratacoes, selecionado, selecionar, fixo = false, permitirEmAnalise = false }: {
  contratacoes: Contratacao[]; selecionado: string; selecionar: (id: string) => void; fixo?: boolean; permitirEmAnalise?: boolean;
}) {
  const elegiveis = contratacoes.filter((c) => c.apto && !c.rescindido && (permitirEmAnalise || !c.em_analise));
  return (
    <section className="min-w-0 space-y-3">
      <h2 className="text-base font-semibold">Contratações do cliente</h2>
      <p className="text-sm text-muted-foreground">A rescisão encerra somente a recorrência selecionada. Parcelas de produtos e serviços pontuais permanecem devidas até a quitação.</p>
      {contratacoes.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma contratação identificada. Contratos anteriores ao sistema precisam ser cadastrados pela equipe.</p>}
      <div className="grid min-w-0 gap-3 md:grid-cols-2">
        {contratacoes.map((c) => (
          <article key={chaveContrato(c)} className="min-w-0 space-y-2 rounded-lg border border-border bg-card p-3">
            <h3 className="break-words text-sm font-semibold">{c.numero || "Contrato anterior ao sistema"}</h3>
            <Badge variant="secondary" className="whitespace-normal">{c.rescindido ? "Recorrência rescindida" : c.em_analise ? "Rescisão em análise" : c.apto ? "Serviço recorrente" : "Produtos / serviços pontuais"}</Badge>
            {Number(c.mensalidade) > 0 && <p className="text-sm">Mensalidade: <b>{formatBRL(c.mensalidade)}</b></p>}
            {Number(c.total_pontual) > 0 && <p className="text-sm">Produtos / pontuais contratados: <b>{formatBRL(c.total_pontual)}</b></p>}
            {Number(c.parcelas_pontuais) > 0 && <p className="text-sm">Parcelas quitadas: {c.parcelas_quitadas ?? 0}/{c.parcelas_pontuais}. Saldo de produtos / pontuais: <b>{formatBRL(c.saldo_pontual)}</b></p>}
            <p className="text-xs text-muted-foreground">Cobranças de produtos e serviços pontuais são mantidas. O saldo considera os lançamentos vinculados à contratação.</p>
          </article>
        ))}
      </div>
      {elegiveis.length > 0 ? (
        <div className="space-y-1">
          <Label htmlFor="rescisao-contrato-selecionado">Contrato recorrente para rescisão</Label>
          <SearchSelect id="rescisao-contrato-selecionado" value={selecionado} onChange={selecionar} disabled={fixo}
            placeholder="Selecione o contrato recorrente"
            options={elegiveis.map((c) => ({ value: chaveContrato(c), label: `${c.numero || "Contrato anterior ao sistema"} — ${formatBRL(c.mensalidade)}/mês` })).sort((a, b) => a.label.localeCompare(b.label, "pt-BR"))} />
        </div>
      ) : <p role="status" className="text-sm text-muted-foreground">Não há contrato recorrente ativo identificado para rescisão. Vendas parceladas não são canceladas por este processo.</p>}
    </section>
  );
}