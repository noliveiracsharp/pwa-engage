import { useMemo, useState } from "react";
import { SomenteGestao } from "@/components/relatorios/EscopoRelatorio";
import { createFileRoute } from "@tanstack/react-router";
import { Loader2, Printer, RefreshCw } from "lucide-react";
import { useFinanceiroRpc } from "@/lib/financeiro-rpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTableRows } from "@/lib/crud";
import { formatBRL, num } from "@/lib/orcamentos";
import { hojeISO } from "@/lib/financeiro";
import { useEmpresaAtiva } from "@/hooks/useEmpresaAtiva";
import { cn } from "@/lib/utils";
import type { Row } from "@/lib/row";
import { CartaoIndicador, FaixaIndicadores, COR_SITUACAO } from "@/components/layout/FaixaIndicadores";
import {
  agingReceber, concentracao, despesasPorCategoria, evolucaoMensal, farol, inadimplencia,
  mesesEntre, pipelinePorTemperatura, prazoMedio, savingCotacoes, taxaConversao,
} from "@/lib/board";

export const Route = createFileRoute("/_authenticated/relatorios_/board")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Painel do Board — ConectCon HUB" },
      { name: "description", content: "Relatório executivo para a diretoria: caixa, receita recorrente, cobrança, ofertas e compras." },
      { property: "og:title", content: "Painel do Board — ConectCon HUB" },
      { property: "og:description", content: "Relatório executivo para a diretoria: caixa, receita recorrente, cobrança, ofertas e compras." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: BoardPageRota,
});

const pct = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
const mesLabel = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString("pt-BR", { month: "short", year: "2-digit" });
const FAROL = { verde: "border-l-success", amarelo: "border-l-warning", vermelho: "border-l-destructive" } as const;

function inicioPadrao() {
  const d = new Date();
  d.setMonth(d.getMonth() - 11, 1);
  return d.toISOString().slice(0, 10);
}

/** Números da empresa inteira: só perfis de gestão abrem (e consultam) este relatório. */
function BoardPageRota() {
  return <SomenteGestao titulo="Painel do Board"><BoardPage /></SomenteGestao>;
}

function BoardPage() {
  const emp = useEmpresaAtiva();

  const { data: orcs = [] } = useTableRows("orcamentos");
  const { data: parceiros = [] } = useTableRows("parceiros");
  const { data: contas = [] } = useTableRows("financeiro_contas_bancarias");
  const { data: cotItens = [] } = useTableRows("cotacoes_itens");
  const { data: cotPrecos = [] } = useTableRows("cotacoes_precos");
  const [desdeEd, setDesde] = useState(inicioPadrao());
  const [ateEd, setAte] = useState(hojeISO());
  // Só consulta ao clicar em Processar.
  const [{ desde, ate }, setAplicado] = useState({ desde: desdeEd, ate: ateEd });
  const { data: titulos = [], isFetching: p1, error: e1 } = useFinanceiroRpc("fn_financeiro_fluxo_caixa", { p_de: desde, p_ate: ate });
  const { data: abertos = [], isFetching: p2, error: e2 } = useFinanceiroRpc("fn_financeiro_controller", {});
  const processando = p1 || p2;
  const erro = (e1 || e2) as Error | null;
  const hoje = hojeISO();

  const nomeParc = (id: string) => {
    const p = parceiros.find((x) => String(x["id"]) === id);
    return String(p?.["nome_fantasia"] || p?.["razao_social"] || p?.["nome"] || "Sem parceiro");
  };

  const d = useMemo(() => {
    const noPeriodo = (o: Row) => { const c = String(o["created_at"] ?? "").slice(0, 10); return c >= desde && c <= ate; };
    const ofertas = orcs.filter(noPeriodo);
    const pipe = pipelinePorTemperatura(ofertas);
    const g = (l: string) => pipe.find((x) => x.label === l);
    const ganho = g("Ganho");
    const perdidas = g("Perdido")?.qtd ?? 0;
    const mrr = pipelinePorTemperatura(orcs).find((x) => x.label === "Ganho")?.mensal ?? 0;
    const misto = orcs.filter((o) => o["faturamento_misto"] === true).length;
    const caixa = contas.reduce((s, c) => s + num(c["saldo_atual"]), 0);
    const limite = contas.reduce((s, c) => s + num(c["saldo_limite"]), 0);
    const evol = evolucaoMensal(titulos, mesesEntre(desde, ate));
    const receita = evol.reduce((s, x) => s + x.receberRealizado, 0);
    const despesa = evol.reduce((s, x) => s + x.pagarRealizado, 0);
    const pmr = prazoMedio(titulos, "receber", desde, ate);
    const pmp = prazoMedio(titulos, "pagar", desde, ate);
    return {
      pipe, ganho, perdidas, mrr, misto, caixa, limite, evol, receita, despesa, pmr, pmp,
      conv: taxaConversao(ganho?.qtd ?? 0, perdidas),
      aging: agingReceber(abertos, hoje),
      inad: inadimplencia(abertos, hoje),
      topRec: concentracao(titulos, "receber", desde, ate),
      topPag: concentracao(titulos, "pagar", desde, ate),
      categorias: despesasPorCategoria(titulos, desde, ate),
      saving: savingCotacoes(cotItens, cotPrecos),
      ticket: ganho && ganho.qtd ? { impl: ganho.implantacao / ganho.qtd, mensal: ganho.mensal / ganho.qtd } : { impl: 0, mensal: 0 },
      totalOfertas: ofertas.length,
    };
  }, [orcs, titulos, abertos, contas, cotItens, cotPrecos, desde, ate, hoje]);

  const resultado = d.receita - d.despesa;
  const margem = d.receita > 0 ? (resultado / d.receita) * 100 : 0;
  const maxEvol = Math.max(1, ...d.evol.flatMap((x) => [x.receberRealizado, x.pagarRealizado, x.receberPrevisto, x.pagarPrevisto]));
  const totalAging = d.aging.reduce((s, x) => s + x.valor, 0) || 1;
  const totalCat = d.categorias.reduce((s, x) => s + x.valor, 0) || 1;

  return (
    <div className="space-y-6 print:space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-bold text-foreground">Painel do Board</h1>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div><Label className="text-xs">De</Label><Input type="date" value={desdeEd} onChange={(e) => setDesde(e.target.value)} /></div>
          <div><Label className="text-xs">Até</Label><Input type="date" value={ateEd} onChange={(e) => setAte(e.target.value)} /></div>
          <Button variant="outline" disabled={processando || !desdeEd || !ateEd || desdeEd > ateEd} onClick={() => setAplicado({ desde: desdeEd, ate: ateEd })}>
            {processando ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1 h-4 w-4" />}Processar
          </Button>
          <Button onClick={() => imprimirBoard()}><Printer className="mr-1 h-4 w-4" /> Imprimir / PDF</Button>
        </div>
      </div>

      {erro && <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive print:hidden">Não foi possível carregar os títulos: {erro.message}</p>}

      <div className="dre-print-src" aria-hidden>
        <div id="board-print" className="dre-doc">
          <header className="dre-head">
            <div className="dre-emp">
              {emp.logo && <img src={String(emp.logo)} alt="" data-no-zoom />}
              <div>
                <div className="dre-emp-nome">{emp.nome}</div>
                <div className="dre-rot">Relatório executivo • Confidencial</div>
              </div>
            </div>
            <div className="dre-head-dir"><div className="dre-rot">Emitido em</div><div>{new Date().toLocaleString("pt-BR")}</div></div>
          </header>
          <div className="dre-titulo">
            <h1>Relatório ao Board</h1>
            <p>Período de {new Date(desde + "T12:00").toLocaleDateString("pt-BR")} a {new Date(ate + "T12:00").toLocaleDateString("pt-BR")}</p>
          </div>
          <table className="dre-kpis"><tbody><tr>
            <td><span>Caixa em bancos</span><strong>{formatBRL(d.caixa)}</strong><small>{d.limite ? `+ ${formatBRL(d.limite)} de limite` : "Saldo da última consulta"}</small></td>
            <td><span>Receita recorrente (MRR)</span><strong>{formatBRL(d.mrr)}</strong><small>Ofertas ganhas</small></td>
            <td><span>Inadimplência +30d</span><strong>{pct(d.inad)}</strong><small>Do saldo a receber</small></td>
            <td><span>Prazo receber × pagar</span><strong>{d.pmr} × {d.pmp} dias</strong></td>
            <td><span>Economia em compras</span><strong>{formatBRL(d.saving.valor)}</strong><small>{pct(d.saving.pct)} nas cotações</small></td>
            <td className="dre-kpi-res"><span>Resultado do período</span><strong>{formatBRL(resultado)}</strong><small>Margem {pct(margem)}</small></td>
          </tr></tbody></table>

          <h2>1. Evolução de contas a receber e a pagar</h2>
          <TabPdf cab={["Mês", "Previsto receber", "Recebido", "Previsto pagar", "Pago", "Resultado"]}
            linhas={d.evol.map((m) => [mesLabel(m.mes), formatBRL(m.receberPrevisto), formatBRL(m.receberRealizado), formatBRL(m.pagarPrevisto), formatBRL(m.pagarRealizado), formatBRL(m.resultado)])}
            tot={["Total", "", formatBRL(d.receita), "", formatBRL(d.despesa), formatBRL(resultado)]} />

          <div className="dre-duas">
            <div>
              <h2>2. Idade dos valores a receber</h2>
              <TabPdf cab={["Faixa", "Qtd.", "Valor", "%"]} linhas={d.aging.map((a) => [a.faixa, String(a.qtd), formatBRL(a.valor), pct((a.valor / totalAging) * 100)])} />
            </div>
            <div>
              <h2>3. Despesas pagas por categoria</h2>
              <TabPdf cab={["Categoria", "Valor", "%"]} linhas={d.categorias.slice(0, 10).map((c) => [c.categoria, formatBRL(c.valor), pct((c.valor / totalCat) * 100)])} />
            </div>
          </div>

          <div className="dre-duas">
            <div>
              <h2>4. Maiores pagadores</h2>
              <TabPdf cab={["Pagador", "Valor", "%", "Acumulado"]} linhas={d.topRec.map((x) => [nomeParc(x.id), formatBRL(x.valor), pct(x.pct), pct(x.acumulado)])} />
            </div>
            <div>
              <h2>5. Maiores fornecedores</h2>
              <TabPdf cab={["Fornecedor", "Valor", "%", "Acumulado"]} linhas={d.topPag.map((x) => [nomeParc(x.id), formatBRL(x.valor), pct(x.pct), pct(x.acumulado)])} />
            </div>
          </div>

          <h2>6. Ofertas e vendas</h2>
          <p>{d.totalOfertas} ofertas no período • Conversão {pct(d.conv)} ({d.ganho?.qtd ?? 0} ganhas, {d.perdidas} perdidas) • Ticket médio {formatBRL(d.ticket.impl)} + {formatBRL(d.ticket.mensal)}/mês • {d.misto} com faturamento misto</p>
          <TabPdf cab={["Temperatura", "Qtd.", "Implantação", "Mensalidade"]} linhas={d.pipe.map((p) => [p.label, String(p.qtd), formatBRL(p.implantacao), formatBRL(p.mensal)])} />

          <h2>7. Compras</h2>
          <p>Nas cotações com dois ou mais fornecedores, o valor fechado foi {formatBRL(d.saving.base - d.saving.valor)} contra {formatBRL(d.saving.base)} da proposta mais cara — economia de {formatBRL(d.saving.valor)} ({pct(d.saving.pct)}).</p>

          <footer className="dre-rodape">Valores realizados e previstos conforme lançamentos do financeiro e ofertas do sistema. Documento de uso interno.</footer>
        </div>
      </div>

      <Secao titulo="Resumo executivo">
        <FaixaIndicadores rotulo="Resumo executivo" className="sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
          <Kpi titulo="Caixa em bancos" valor={formatBRL(d.caixa)} sub={d.limite ? `+ ${formatBRL(d.limite)} de limite` : "Saldo da última consulta"} cor={farol(d.caixa, 1, 0)} />
          <Kpi titulo="Receita recorrente (MRR)" valor={formatBRL(d.mrr)} sub="Ofertas ganhas" cor={farol(d.mrr, 1, 0)} />
          <Kpi titulo="Resultado do período" valor={formatBRL(resultado)} sub={`Margem ${pct(margem)}`} cor={farol(margem, 15, 0)} />
          <Kpi titulo="Inadimplência +30d" valor={pct(d.inad)} sub="Do saldo a receber" cor={farol(d.inad, 5, 15, true)} />
          <Kpi titulo="Prazo receber × pagar" valor={`${d.pmr} × ${d.pmp} dias`} sub={d.pmr > d.pmp ? "Recebe depois de pagar" : "Prazos equilibrados"} cor={farol(d.pmr - d.pmp, 0, 15, true)} />
          <Kpi titulo="Economia em compras" valor={formatBRL(d.saving.valor)} sub={`${pct(d.saving.pct)} nas cotações`} cor={farol(d.saving.pct, 5, 1)} />
        </FaixaIndicadores>
      </Secao>

      <Secao titulo="Evolução de contas a receber e a pagar">
        <div className="overflow-x-auto">
          <div className="flex min-w-[640px] items-end gap-2" style={{ height: 180 }}>
            {d.evol.map((m) => (
              <div key={m.mes} className="flex flex-1 flex-col items-center gap-1">
                <div className="flex h-[150px] w-full items-end justify-center gap-0.5">
                  <div className="w-1/4 rounded-t bg-success" style={{ height: `${(m.receberRealizado / maxEvol) * 100}%` }} title={`Recebido ${formatBRL(m.receberRealizado)}`} />
                  <div className="w-1/4 rounded-t bg-success/30" style={{ height: `${(m.receberPrevisto / maxEvol) * 100}%` }} title={`A receber previsto ${formatBRL(m.receberPrevisto)}`} />
                  <div className="w-1/4 rounded-t bg-destructive" style={{ height: `${(m.pagarRealizado / maxEvol) * 100}%` }} title={`Pago ${formatBRL(m.pagarRealizado)}`} />
                  <div className="w-1/4 rounded-t bg-destructive/30" style={{ height: `${(m.pagarPrevisto / maxEvol) * 100}%` }} title={`A pagar previsto ${formatBRL(m.pagarPrevisto)}`} />
                </div>
                <span className="text-[10px] text-muted-foreground">{mesLabel(m.mes)}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-4 text-xs text-muted-foreground">
          <Legenda c="bg-success" t="Recebido" /><Legenda c="bg-success/30" t="Previsto a receber" />
          <Legenda c="bg-destructive" t="Pago" /><Legenda c="bg-destructive/30" t="Previsto a pagar" />
        </div>
        <Tabela
          cab={["Mês", "Previsto receber", "Recebido", "Previsto pagar", "Pago", "Resultado"]}
          linhas={d.evol.map((m) => [mesLabel(m.mes), formatBRL(m.receberPrevisto), formatBRL(m.receberRealizado), formatBRL(m.pagarPrevisto), formatBRL(m.pagarRealizado), formatBRL(m.resultado)])}
          rodape={["Total", "", formatBRL(d.receita), "", formatBRL(d.despesa), formatBRL(resultado)]}
        />
      </Secao>

      <div className="grid gap-6 lg:grid-cols-2">
        <Secao titulo="Idade dos valores a receber">
          <div className="space-y-2">
            {d.aging.map((a, i) => (
              <Barra key={a.faixa} rotulo={`${a.faixa} (${a.qtd})`} valor={formatBRL(a.valor)} pct={(a.valor / totalAging) * 100}
                cor={i === 0 ? "bg-success" : i <= 2 ? "bg-warning" : "bg-destructive"} />
            ))}
          </div>
        </Secao>
        <Secao titulo="Despesas pagas por categoria">
          <div className="space-y-2">
            {d.categorias.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma despesa paga no período.</p>}
            {d.categorias.slice(0, 10).map((c) => (
              <Barra key={c.categoria} rotulo={c.categoria} valor={formatBRL(c.valor)} pct={(c.valor / totalCat) * 100} cor="bg-primary" />
            ))}
          </div>
        </Secao>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Secao titulo="Maiores pagadores (dependência de clientes)">
          <Tabela cab={["Pagador", "Valor", "%", "Acumulado"]} linhas={d.topRec.map((x) => [nomeParc(x.id), formatBRL(x.valor), pct(x.pct), pct(x.acumulado)])} />
          {d.topRec[0] && d.topRec[0].pct > 20 && <p className="mt-2 text-xs text-destructive">Atenção: um único pagador responde por mais de 20% da receita.</p>}
        </Secao>
        <Secao titulo="Maiores fornecedores">
          <Tabela cab={["Fornecedor", "Valor", "%", "Acumulado"]} linhas={d.topPag.map((x) => [nomeParc(x.id), formatBRL(x.valor), pct(x.pct), pct(x.acumulado)])} />
        </Secao>
      </div>

      <Secao titulo="Ofertas e vendas">
        <FaixaIndicadores rotulo="Indicadores de ofertas e vendas" className="mb-4 sm:grid-cols-2 md:grid-cols-4">
          <Kpi titulo="Ofertas no período" valor={String(d.totalOfertas)} />
          <Kpi titulo="Taxa de conversão" valor={pct(d.conv)} sub={`${d.ganho?.qtd ?? 0} ganhas • ${d.perdidas} perdidas`} cor={farol(d.conv, 30, 15)} />
          <Kpi titulo="Ticket médio" valor={formatBRL(d.ticket.impl)} sub={`+ ${formatBRL(d.ticket.mensal)}/mês`} />
          <Kpi titulo="Com faturamento misto" valor={String(d.misto)} sub="Mais de um pagador" />
        </FaixaIndicadores>
        <Tabela cab={["Temperatura", "Qtd", "Implantação", "Mensalidade"]} linhas={d.pipe.map((p) => [p.label, String(p.qtd), formatBRL(p.implantacao), formatBRL(p.mensal)])} />
      </Secao>

      <Secao titulo="Compras">
        <p className="text-sm text-muted-foreground">
          Nas cotações com dois ou mais fornecedores, o valor fechado foi <b className="text-foreground">{formatBRL(d.saving.base - d.saving.valor)}</b> contra{" "}
          <b className="text-foreground">{formatBRL(d.saving.base)}</b> da proposta mais cara — economia de <b className="text-success">{formatBRL(d.saving.valor)} ({pct(d.saving.pct)})</b>.
        </p>
      </Secao>
    </div>
  );
}

function TabPdf({ cab, linhas, tot }: { cab: string[]; linhas: string[][]; tot?: string[] }) {
  return (
    <table className="dre-tab">
      <thead><tr>{cab.map((c, i) => <th key={c} className={i > 0 ? "r" : ""}>{c}</th>)}</tr></thead>
      <tbody>
        {linhas.length === 0 && <tr><td colSpan={cab.length}>Sem dados no período.</td></tr>}
        {linhas.map((l, i) => <tr key={i}>{l.map((c, j) => <td key={j} className={j > 0 ? "r" : ""}>{c}</td>)}</tr>)}
        {tot && <tr className="tot">{tot.map((c, j) => <td key={j} className={j > 0 ? "r" : ""}>{c}</td>)}</tr>}
      </tbody>
    </table>
  );
}

/** Clona o relatório para fora do layout e imprime só ele (mesmo modelo do DRE). */
function imprimirBoard() {
  const src = document.getElementById("board-print");
  if (!src) return;
  const host = document.createElement("div");
  host.className = "dre-print-host";
  host.appendChild(src.cloneNode(true));
  document.body.appendChild(host);
  document.documentElement.classList.add("dre-printing");
  const limpar = () => {
    document.documentElement.classList.remove("dre-printing");
    host.remove();
    window.removeEventListener("afterprint", limpar);
  };
  window.addEventListener("afterprint", limpar);
  const imgs = Array.from(host.querySelectorAll("img"));
  Promise.all(imgs.map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; })))).then(() =>
    setTimeout(() => window.print(), 50),
  );
}

function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-card p-4 break-inside-avoid">
      <h2 className="mb-3 text-base font-semibold text-foreground">{titulo}</h2>
      {children}
    </section>
  );
}

function Kpi({ titulo, valor, sub, cor }: { titulo: string; valor: string; sub?: string; cor?: keyof typeof FAROL }) {
  return <CartaoIndicador rotulo={titulo} valor={valor} sub={sub} cor={cor ? COR_SITUACAO[cor] : COR_SITUACAO.neutro} className="bg-background" />;
}

function Barra({ rotulo, valor, pct: p, cor }: { rotulo: string; valor: string; pct: number; cor: string }) {
  return (
    <div>
      <div className="flex justify-between text-xs"><span>{rotulo}</span><span className="font-medium">{valor}</span></div>
      <div className="mt-1 h-2 rounded bg-muted"><div className={cn("h-2 rounded", cor)} style={{ width: `${Math.min(100, p)}%` }} /></div>
    </div>
  );
}

function Legenda({ c, t }: { c: string; t: string }) {
  return <span className="flex items-center gap-1"><span className={cn("h-2.5 w-2.5 rounded-sm", c)} />{t}</span>;
}

function Tabela({ cab, linhas, rodape }: { cab: string[]; linhas: string[][]; rodape?: string[] }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="border-b border-border text-left text-xs text-muted-foreground">{cab.map((c, i) => <th key={c} className={cn("p-2", i > 0 && "text-right")}>{c}</th>)}</tr></thead>
        <tbody>
          {linhas.length === 0 && <tr><td colSpan={cab.length} className="p-3 text-center text-muted-foreground">Sem dados no período.</td></tr>}
          {linhas.map((l, i) => <tr key={i} className="border-b border-border/50">{l.map((c, j) => <td key={j} className={cn("p-2", j > 0 && "text-right")}>{c}</td>)}</tr>)}
        </tbody>
        {rodape && <tfoot><tr className="font-semibold">{rodape.map((c, j) => <td key={j} className={cn("p-2", j > 0 && "text-right")}>{c}</td>)}</tr></tfoot>}
      </table>
    </div>
  );
}
