import { Fragment, useMemo, useState } from "react";
import { SomenteGestao } from "@/components/relatorios/EscopoRelatorio";
import { createFileRoute } from "@tanstack/react-router";
import { ChevronDown, ChevronRight, Loader2, Printer, RefreshCw } from "lucide-react";
import { useFinanceiroRpc } from "@/lib/financeiro-rpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTableRows } from "@/lib/crud";
import { formatBRL } from "@/lib/orcamentos";
import { useEmpresaAtiva } from "@/hooks/useEmpresaAtiva";
import { mesesEntre } from "@/lib/board";
import { coberturaMensal, farolCobertura, margemContratacao, referenciaCobertura } from "@/lib/cobertura-recorrencia";
import { cn } from "@/lib/utils";
import { PeriodoNavegavel } from "@/components/financeiro/PeriodoNavegavel";
import { periodoPreset, type Periodo } from "@/lib/periodo-vencimento";
import { CartaoIndicador, FaixaIndicadores, COR_SITUACAO } from "@/components/layout/FaixaIndicadores";

export const Route = createFileRoute("/_authenticated/relatorios_/cobertura")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Cobertura da Recorrência — ConectCon HUB" },
      { name: "description", content: "Mostra se a receita recorrente cobre a folha e as despesas fixas, mês a mês." },
      { property: "og:title", content: "Cobertura da Recorrência — ConectCon HUB" },
      { property: "og:description", content: "Receita recorrente, folha e despesas fixas por período." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: CoberturaPageRota,
});

const mesLabel = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString("pt-BR", { month: "short", year: "2-digit" });
const pct = (v: number | null) => (v == null ? "—" : `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`);
const COR = { verde: "text-success", amarelo: "text-warning", vermelho: "text-destructive", neutro: "text-muted-foreground" } as const;
const BORDA = { verde: "border-l-success", amarelo: "border-l-warning", vermelho: "border-l-destructive", neutro: "border-l-border" } as const;

/** Números da empresa inteira: só perfis de gestão abrem (e consultam) este relatório. */
function CoberturaPageRota() {
  return <SomenteGestao titulo="Cobertura da recorrência"><CoberturaPage /></SomenteGestao>;
}

function CoberturaPage() {
  const emp = useEmpresaAtiva();
  const { data: itens = [] } = useTableRows("itens");
  // Sempre inicia no mês vigente, como em Contas a Receber.
  const [per, setPer] = useState<Periodo>(() => periodoPreset("mes"));
  const desdeEd = per.de;
  const ateEd = per.ate;
  const [seguranca, setSeguranca] = useState(10);
  // Só consulta ao clicar em Processar.
  const [{ desde, ate, rodada }, setAplicado] = useState({ desde: desdeEd, ate: ateEd, rodada: 0 });
  const ok = rodada > 0;
  const { data: titulos = [], isFetching: p1, error: e1 } = useFinanceiroRpc("fn_financeiro_titulos_periodo", { p_de: desde, p_ate: ate }, ok, ["cobertura", rodada]);
  const { data: linhas = [], isFetching: p2, error: e2 } = useFinanceiroRpc("fn_financeiro_titulos_itens_periodo", { p_de: desde, p_ate: ate }, ok, ["cobertura-itens", rodada]);
  const processando = p1 || p2;
  const erro = (e1 || e2) as Error | null;
  const mesAtual = new Date().toISOString().slice(0, 7);
  const [aberto, setAberto] = useState(false);
  const [abertoFolha, setAbertoFolha] = useState(false);
  const [abertoDemais, setAbertoDemais] = useState(false);
  const [regime, setRegime] = useState<"misto" | "previsto" | "realizado">("misto");

  const meses = useMemo(() => {
    const lista = mesesEntre(desde, ate);
    if (regime !== "misto") return coberturaMensal(titulos, linhas, itens, lista, regime);
    // Meses fechados: realizado; mês atual e futuros: previsto (vencimento), para o mês corrente não aparecer zerado.
    const real = coberturaMensal(titulos, linhas, itens, lista.filter((m) => m < mesAtual), "realizado");
    const prev = coberturaMensal(titulos, linhas, itens, lista.filter((m) => m >= mesAtual), "previsto");
    return [...real, ...prev];
  }, [titulos, linhas, itens, desde, ate, mesAtual, regime]);
  const regimeMes = (m: string) => (regime !== "misto" ? regime : m < mesAtual ? "realizado" : "previsto");

  const fechados = meses.filter((m) => m.mes < mesAtual).slice(-3);
  const base = referenciaCobertura(meses);
  const farol = farolCobertura(base?.cobertura ?? null);
  const margem = margemContratacao(fechados.length ? fechados : base ? [base] : [], seguranca);
  const catsFolha = [...new Set(meses.flatMap((m) => Object.keys(m.folhaCat)))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const catsDemais = [...new Set(meses.flatMap((m) => Object.keys(m.demaisCat)))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const expansivel = (rotulo: string, ab: boolean, set: (f: (v: boolean) => boolean) => void, valor: (m: (typeof meses)[number]) => number, cls = "") => (
    <tr className={cn("border-b border-border", cls)}>
      <td className="py-1.5 pr-3">
        <button type="button" className="inline-flex items-center gap-1" aria-expanded={ab} onClick={() => set((v) => !v)}>
          {ab ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}{rotulo}
        </button>
      </td>
      {meses.map((m) => <td key={m.mes} className="py-1.5 px-2 text-right tabular-nums">{formatBRL(valor(m))}</td>)}
    </tr>
  );
  const planos = [...new Set(meses.flatMap((m) => Object.keys(m.planos)))].sort((a, b) => a.localeCompare(b, "pt-BR"));

  const linhaTabela = (rotulo: string, valor: (m: (typeof meses)[number]) => number, cls = "") => (
    <tr className={cn("border-b border-border", cls)}>
      <td className="py-1.5 pr-3">{rotulo}</td>
      {meses.map((m) => <td key={m.mes} className="py-1.5 px-2 text-right tabular-nums">{formatBRL(valor(m))}</td>)}
    </tr>
  );

  return (
    <div className="space-y-6">
      <div className="print:hidden">
        <h1 className="text-2xl font-bold text-foreground">Cobertura da Recorrência</h1>
        <p className="text-sm text-muted-foreground">A receita recorrente paga sozinha a folha e as despesas do mês?</p>
      </div>
      <div className="flex flex-wrap items-end gap-2 print:hidden">
        <PeriodoNavegavel label="Período" value={per} onChange={setPer} mesesCompletos />
        <div>
          <Label htmlFor="cob-regime" className="text-xs">Visão</Label>
          <select id="cob-regime" className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={regime} onChange={(e) => setRegime(e.target.value as typeof regime)}>
            <option value="previsto">Previsto (vencimento)</option>
            <option value="misto">Previsto e realizado</option>
            <option value="realizado">Realizado (pagamento)</option>
          </select>
        </div>
        <div><Label htmlFor="cob-seg" className="text-xs">Folga de segurança (%)</Label><Input id="cob-seg" type="number" min={0} max={100} className="w-28" value={seguranca} onChange={(e) => setSeguranca(Math.min(100, Math.max(0, Number(e.target.value) || 0)))} /></div>
        <Button variant="outline" disabled={processando || !desdeEd || !ateEd || desdeEd > ateEd} onClick={() => setAplicado((a) => ({ desde: desdeEd, ate: ateEd, rodada: a.rodada + 1 }))}>
          {processando ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1 h-4 w-4" />}Processar
        </Button>
        <Button disabled={!ok} onClick={() => imprimir()}><Printer className="mr-1 h-4 w-4" /> Imprimir / PDF</Button>
      </div>

      {erro && <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">Não foi possível carregar os títulos: {erro.message}</p>}
      {!ok && <p className="rounded-md border border-border bg-muted/40 p-4 text-sm text-muted-foreground">Escolha o período e clique em <strong>Processar</strong>. Na visão Previsto e realizado, meses passados usam recebimentos e pagamentos; o mês atual e os futuros usam os vencimentos previstos.</p>}

      {ok && (
        <div id="cobertura-print" className="space-y-6">
          <FaixaIndicadores rotulo="Indicadores de cobertura" className="sm:grid-cols-2 lg:grid-cols-4">
            <Kpi titulo={`Receita recorrente (${base ? mesLabel(base.mes) : "período selecionado"})`} valor={formatBRL(base?.recorrente ?? 0)} nota={`Mensalidades do mês (${base ? regimeMes(base.mes) : "previsto"})`} />
            <Kpi titulo="Folha + despesas fixas" valor={formatBRL((base?.folha ?? 0) + (base?.demais ?? 0))} nota={`${base ? `${mesLabel(base.mes)} • ` : ""}Folha ${formatBRL(base?.folha ?? 0)}`} />
            <Kpi titulo="Índice de cobertura" valor={pct(base?.cobertura ?? null)} nota={`${base ? `${mesLabel(base.mes)} • ` : ""}${farol === "verde" ? "A recorrência paga a estrutura" : farol === "amarelo" ? "No limite do equilíbrio" : farol === "vermelho" ? "Depende de vendas pontuais" : "Sem custos no mês"}`} farol={farol} />
            <Kpi titulo="Margem para contratar" valor={formatBRL(margem)} nota={`Por mês, com ${seguranca}% de folga${fechados.length ? ` • média de ${fechados.length} mês(es) fechado(s)` : base ? ` • ${mesLabel(base.mes)}` : ""}`} farol={margem > 0 ? "verde" : "vermelho"} />
          </FaixaIndicadores>

          <div className="overflow-x-auto rounded-lg border border-border bg-card p-4">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted-foreground">
                  <th className="py-2 pr-3 text-left font-medium">Mês a mês</th>
                  {meses.map((m) => (
                    <th key={m.mes} className="px-2 py-2 text-right font-medium capitalize">
                      {mesLabel(m.mes)}<div className="text-[10px] font-normal">{regimeMes(m.mes)}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-border font-semibold">
                  <td className="py-1.5 pr-3">
                    <button type="button" className="inline-flex items-center gap-1" aria-expanded={aberto} onClick={() => setAberto((v) => !v)}>
                      {aberto ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}Receita recorrente
                    </button>
                  </td>
                  {meses.map((m) => <td key={m.mes} className="py-1.5 px-2 text-right tabular-nums">{formatBRL(m.recorrente)}</td>)}
                </tr>
                {aberto && planos.map((p) => (
                  <Fragment key={p}>{linhaTabela(`• ${p}`, (m) => m.planos[p] ?? 0, "text-muted-foreground")}</Fragment>
                ))}
                {expansivel("Folha de pagamento", abertoFolha, setAbertoFolha, (m) => -m.folha)}
                {abertoFolha && catsFolha.map((c) => <Fragment key={`f-${c}`}>{linhaTabela(`• ${c}`, (m) => -(m.folhaCat[c] ?? 0), "text-muted-foreground")}</Fragment>)}
                {expansivel("Demais despesas fixas", abertoDemais, setAbertoDemais, (m) => -m.demais)}
                {abertoDemais && catsDemais.map((c) => <Fragment key={`d-${c}`}>{linhaTabela(`• ${c}`, (m) => -(m.demaisCat[c] ?? 0), "text-muted-foreground")}</Fragment>)}
                {linhaTabela("(-) Total de custos e despesas fixas", (m) => -(m.folha + m.demais), "font-semibold")}
                <tr className="border-b-2 border-border font-semibold">
                  <td className="py-1.5 pr-3">Sobra da recorrência</td>
                  {meses.map((m) => <td key={m.mes} className={cn("py-1.5 px-2 text-right tabular-nums", m.saldoRecorrente < 0 ? "text-destructive" : "text-success")}>{formatBRL(m.saldoRecorrente)}</td>)}
                </tr>
                <tr className="border-b border-border">
                  <td className="py-1.5 pr-3">Índice de cobertura</td>
                  {meses.map((m) => <td key={m.mes} className={cn("py-1.5 px-2 text-right tabular-nums font-medium", COR[farolCobertura(m.cobertura)])}>{pct(m.cobertura)}</td>)}
                </tr>
                <tr><td colSpan={meses.length + 1} className="pt-4 pb-1 text-xs font-semibold uppercase text-muted-foreground">Caixa extra (não paga custo fixo)</td></tr>
                {linhaTabela("Venda de produtos", (m) => m.produto)}
                {linhaTabela("(-) Fornecedores / compra de produtos", (m) => -m.custoProduto, "text-muted-foreground")}
                {linhaTabela("(=) Margem dos produtos", (m) => m.produto - m.custoProduto, "font-medium")}
                {linhaTabela("Serviços pontuais", (m) => m.pontual)}
                {linhaTabela("(-) Serviços de terceiros", (m) => -m.custoPontual, "text-muted-foreground")}
                {linhaTabela("(=) Margem dos serviços pontuais", (m) => m.pontual - m.custoPontual, "font-medium")}
                <tr className="font-semibold">
                  <td className="py-1.5 pr-3">Resultado total do mês</td>
                  {meses.map((m) => <td key={m.mes} className={cn("py-1.5 px-2 text-right tabular-nums", m.resultadoTotal < 0 && "text-destructive")}>{formatBRL(m.resultadoTotal)}</td>)}
                </tr>
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground print:hidden">
            Recorrente: itens ou títulos com categoria/descrição de mensalidade, recorrente, locação, comodato ou monitoramento. Produto: itens de natureza Produto ou categoria de venda. Folha: despesas com folha, salários, pró-labore e encargos. Pagamentos a fornecedores de produtos e serviços de terceiros abatem o caixa extra, não as despesas fixas. Folga de segurança: reserva sobre a recorrência que não é usada para novas contratações. {emp.nome ? `Empresa: ${emp.nome}.` : ""}
          </p>
        </div>
      )}
    </div>
  );
}

function Kpi({ titulo, valor, nota, farol = "neutro" }: { titulo: string; valor: string; nota: string; farol?: keyof typeof BORDA }) {
  return <CartaoIndicador rotulo={titulo} valor={<span className={cn(farol !== "neutro" && COR[farol])}>{valor}</span>} sub={nota} cor={COR_SITUACAO[farol]} />;
}

function imprimir() {
  const src = document.getElementById("cobertura-print");
  if (!src) return;
  const host = document.createElement("div");
  host.className = "dre-print-host";
  const doc = document.createElement("div");
  doc.className = "dre-doc";
  doc.innerHTML = `<div class="dre-titulo"><h1>Cobertura da Recorrência</h1><p>Confidencial • Emitido em ${new Date().toLocaleString("pt-BR")}</p></div>`;
  doc.appendChild(src.cloneNode(true));
  host.appendChild(doc);
  document.body.appendChild(host);
  document.documentElement.classList.add("dre-printing");
  const limpar = () => {
    document.documentElement.classList.remove("dre-printing");
    host.remove();
    window.removeEventListener("afterprint", limpar);
  };
  window.addEventListener("afterprint", limpar);
  window.print();
}
