import { FileText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatBRL, formatDate } from "@/lib/orcamentos";
import { cn } from "@/lib/utils";
import { ROTULO_SITUACAO, chaveContrato, resumoItens, situacaoContrato, type CentralContratos, type SituacaoContrato } from "@/lib/contratos-central";
import type { Contratacao } from "@/lib/rescisao";

export { chaveContrato };

const COR_SITUACAO: Record<SituacaoContrato, string> = {
  ativo: "border-success/50 bg-success/15 text-foreground",
  analise: "border-warning bg-warning/15 text-warning-foreground dark:text-warning",
  rescindido: "border-destructive/40 bg-destructive/10 text-destructive",
  pontual: "border-border bg-muted text-muted-foreground",
};
const nomeDe = (c: Contratacao) => c.numero || "Contrato anterior ao sistema";
const tipoDe = (c: Contratacao) => (c.apto ? "Serviço recorrente" : "Produtos / pontuais");
const vigenciaDe = (c: Contratacao) => (!c.apto ? "—" : c.prazo_indeterminado || !c.vigencia_meses ? "Indeterminado" : `${c.vigencia_meses} meses`);

function Valor({ c }: { c: Contratacao }) {
  const mensal = Number(c.mensalidade) > 0 && c.apto, pontual = Number(c.total_pontual) > 0;
  return (
    <span className="block tabular-nums">
      {mensal && <span className="block font-medium">{formatBRL(c.mensalidade)}/mês</span>}
      {pontual && <span className={cn("block", mensal && "text-xs text-muted-foreground")}>{formatBRL(c.total_pontual)}{mensal ? " em produtos / pontuais" : ""}</span>}
      {!mensal && !pontual && "—"}
      {Number(c.parcelas_pontuais) > 0 && <span className="block text-xs text-muted-foreground">{c.parcelas_quitadas ?? 0}/{c.parcelas_pontuais} parcelas quitadas · saldo {formatBRL(c.saldo_pontual)}</span>}
    </span>
  );
}

/**
 * Contratações do cliente em tabela clicável (cartões no celular). Compartilhada entre a equipe e o link do síndico:
 * sem `detalhar`, só o contrato recorrente que pode ser rescindido é selecionável.
 */
export function ContratacoesCliente({ contratacoes, selecionado, selecionar, fixo = false, permitirEmAnalise = false, detalhar = false, central }: {
  contratacoes: Contratacao[]; selecionado: string; selecionar: (id: string) => void; fixo?: boolean; permitirEmAnalise?: boolean;
  /** Equipe: qualquer linha abre o detalhe da contratação. */
  detalhar?: boolean;
  /** Itens e PDF de cada contratação (somente para a equipe). */
  central?: CentralContratos | null | undefined;
}) {
  const elegivel = (c: Contratacao) => !!c.apto && !c.rescindido && (permitirEmAnalise || !c.em_analise);
  const clicavel = (c: Contratacao) => !fixo && (detalhar || elegivel(c));
  const temElegivel = contratacoes.some(elegivel);
  const situacao = (c: Contratacao) => {
    const s = situacaoContrato(c);
    return <Badge variant="outline" className={cn("whitespace-nowrap", COR_SITUACAO[s])}>{ROTULO_SITUACAO[s]}</Badge>;
  };
  const servicos = (c: Contratacao) => resumoItens(central?.itens[chaveContrato(c)]) || "—";
  const temPdf = (c: Contratacao) => !!central?.arquivos[chaveContrato(c)];

  return (
    <section className="min-w-0 space-y-3" aria-labelledby="contratacoes-titulo">
      <h2 id="contratacoes-titulo" className="text-base font-semibold">Contratações do cliente</h2>
      <p className="text-sm text-muted-foreground">
        {detalhar ? "Clique em uma contratação para ver os serviços, o contrato em PDF e as condições. " : temElegivel && !fixo ? "Escolha o contrato recorrente que deseja rescindir. " : ""}
        A rescisão encerra somente a recorrência selecionada. Parcelas de produtos e serviços pontuais permanecem devidas até a quitação.
      </p>
      {contratacoes.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma contratação identificada. Contratos anteriores ao sistema precisam ser cadastrados pela equipe.</p>}

      {contratacoes.length > 0 && (
        <>
          {/* Celular: um cartão por contratação. */}
          <ul className="grid min-w-0 gap-2 sm:hidden">
            {contratacoes.map((c) => {
              const k = chaveContrato(c), ativo = k === selecionado;
              const corpo = (
                <>
                  <span className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                    <span className="min-w-0 break-words text-sm font-semibold">{nomeDe(c)}</span>
                    {situacao(c)}
                  </span>
                  <span className="block text-xs text-muted-foreground">{tipoDe(c)}{c.apto && c.inicio ? ` · desde ${formatDate(c.inicio)} · ${vigenciaDe(c)}` : ""}</span>
                  <span className="block text-sm"><Valor c={c} /></span>
                  {central && <span className="block break-words text-xs text-muted-foreground">{servicos(c)}</span>}
                  {temPdf(c) && <span className="flex items-center gap-1 text-xs text-muted-foreground"><FileText className="size-3.5 shrink-0" aria-hidden /> Contrato em PDF anexado</span>}
                </>
              );
              const classe = cn("block w-full min-w-0 space-y-1.5 rounded-lg border border-border bg-card p-3 text-left",
                ativo && "border-primary bg-primary/10 shadow-[inset_3px_0_0_var(--primary)]");
              return (
                <li key={k} className="min-w-0">
                  {clicavel(c)
                    ? <button type="button" aria-pressed={ativo} onClick={() => selecionar(k)} className={cn(classe, "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring")}>{corpo}</button>
                    : <div className={classe}>{corpo}</div>}
                </li>
              );
            })}
          </ul>

          {/* Tablet e computador: tabela clicável. */}
          <div className="hidden min-w-0 overflow-x-auto rounded-lg border border-border sm:block">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="sr-only">Contratações do cliente</caption>
              <thead>
                <tr className="border-b border-border bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th scope="col" className="px-3 py-2 font-medium">Contrato</th>
                  <th scope="col" className="px-3 py-2 font-medium">Tipo</th>
                  <th scope="col" className="px-3 py-2 font-medium">Início</th>
                  <th scope="col" className="px-3 py-2 font-medium">Vigência</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Valor</th>
                  {central && <th scope="col" className="px-3 py-2 font-medium">Serviços</th>}
                  {central && <th scope="col" className="px-3 py-2 text-center font-medium">PDF</th>}
                  <th scope="col" className="px-3 py-2 font-medium">Situação</th>
                </tr>
              </thead>
              <tbody>
                {contratacoes.map((c) => {
                  const k = chaveContrato(c), ativo = k === selecionado, pode = clicavel(c);
                  return (
                    <tr key={k} aria-selected={ativo} onClick={pode ? () => selecionar(k) : undefined}
                      className={cn("border-b border-border align-top last:border-0", pode && "cursor-pointer hover:bg-muted/50")}>
                      <td className="whitespace-nowrap px-3 py-2.5 font-semibold">
                        {pode
                          ? <button type="button" aria-pressed={ativo} className="rounded text-left underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{nomeDe(c)}</button>
                          : nomeDe(c)}
                      </td>
                      <td className="px-3 py-2.5 text-muted-foreground">{tipoDe(c)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">{c.apto && c.inicio ? formatDate(c.inicio) : "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">{vigenciaDe(c)}</td>
                      <td className="px-3 py-2.5 text-right"><Valor c={c} /></td>
                      {central && <td className="max-w-56 px-3 py-2.5 text-muted-foreground">{servicos(c)}</td>}
                      {central && <td className="px-3 py-2.5 text-center">{temPdf(c)
                        ? <FileText className="mx-auto size-4 text-primary" role="img" aria-label="Contrato em PDF anexado" />
                        : <span aria-label="Sem PDF">—</span>}</td>}
                      <td className="px-3 py-2.5">{situacao(c)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      {!temElegivel && <p role="status" className="text-sm text-muted-foreground">Não há contrato recorrente ativo identificado para rescisão. Vendas parceladas não são canceladas por este processo.</p>}
    </section>
  );
}
