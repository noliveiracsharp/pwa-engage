import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { FileUp, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useAudit } from "@/lib/audit";
import { rowId, text } from "@/lib/crud";
import { formatBRL, formatDate, round2 } from "@/lib/orcamentos";
import { erroFinanceiro } from "@/lib/financeiro-db";
import { lerFaturaCartao } from "@/lib/fatura-importacao.functions";
import { lerTextoFatura, chaveItem, ehDespesa, ehCreditoFatura, totalLiquidoFatura, chavesImportacao, chaveParcela, limparDescricao, descricaoCartao, lancamentosDaLinha, parcelasJaPassadas, parcelasFuturas, type ItemFaturaLido } from "@/lib/fatura-importacao";
import type { Row } from "@/lib/row";
import { cn } from "@/lib/utils";
import { cartaoDaFatura } from "@/lib/cartoes-painel";
import { empresaDaConsulta } from "@/lib/financeiro-contexto";
import { pick } from "@/lib/row";
import { confirmar } from "@/components/layout/DialogoGlobal";
import { EstornosFaturaAviso } from "./EstornosFaturaAviso";
import { identificarEstornosCasados } from "@/lib/fatura-importacao";

type Linha = ItemFaturaLido & { id: number; marcado: boolean; cartao_id: string; categoria: string; parceiro_id: string; centro_id: string; texto: string; jaLancado: boolean };

const nomeP = (p: Row) => text(p["nome_fantasia"] || p["razao_social"]) || "—";
async function textoDoPdf(f: File): Promise<string> {
  const pdfjs = await (await import("@/lib/pdf-worker")).prepararPdfjs();
  const doc = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const c = await (await doc.getPage(i)).getTextContent();
    const rows = new Map<number, [number, string][]>();
    for (const it of c.items) {
      if (!("str" in it) || !it.str.trim()) continue;
      const y = Math.round(it.transform[5] / 3);
      const r = rows.get(y) ?? []; r.push([it.transform[4], it.str]); rows.set(y, r);
    }
    [...rows.entries()].sort((a, b) => b[0] - a[0]).forEach(([, r]) => out.push(r.sort((a, b) => a[0] - b[0]).map((x) => x[1]).join(" ")));
  }
  return out.join("\n");
}

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");

export function ImportarFaturaDialog({ cartoes, parceiros, categorias, centrosCusto = [], onClose, onSaved }: {
  cartoes: Row[]; parceiros: Row[]; categorias: string[]; centrosCusto?: Row[]; onClose: () => void; onSaved: () => void;
}) {
  const ler = useServerFn(lerFaturaCartao);
  const { isMaster, empresa, usuario, escopoFinanceiro } = useAuth();
  const { empresaId } = useAudit();
  const [etapa, setEtapa] = useState<"arquivo" | "lendo" | "revisar">("arquivo");
  const [venc, setVenc] = useState("");
  const [totalPdf, setTotalPdf] = useState<number | null>(null);
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [fornPadrao, setFornPadrao] = useState("");
  const [centroPadrao, setCentroPadrao] = useState("");
  // Meses já fechados ficam como estão: por padrão só entram a parcela desta fatura e as futuras.
  const [lancarAnteriores, setLancarAnteriores] = useState(false);
  // Fatura única: 1 título com o total a pagar, que bate com o débito no banco.
  const [modo, setModo] = useState<"consolidada" | "detalhada">("detalhada");
  const [cartaoFat, setCartaoFat] = useState("");
  const [valorFat, setValorFat] = useState("");
  const [categoriaFat, setCategoriaFat] = useState("");
  const [jaExiste, setJaExiste] = useState(0);
  const [salvando, setSalvando] = useState(false);

  const fornecedores = useMemo(() => parceiros.filter((p) => p["is_fornecedor"] === true)
    .map((p) => ({ value: text(rowId(p)), label: nomeP(p), keywords: [text(p["documento"])] }))
    .sort((a, b) => a.label.localeCompare(b.label)), [parceiros]);
  const cartaoOpts = cartoes.map((c) => ({ value: text(rowId(c)), label: `${text(c["descricao"])}${c["final4"] ? ` • final ${text(c["final4"])}` : ""}${c["ativo"] === false ? " • Inativo" : ""}` })).sort((a,b) => a.label.localeCompare(b.label, "pt-BR"));
  const centroOpts = useMemo(() => centrosCusto.filter((c) => c["status"] !== false && c["ativo"] !== false)
    .map((c) => ({ value: text(rowId(c)), label: [text(c["codigo"]), text(c["descricao"])].filter(Boolean).join(" - ") || "—" }))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR")), [centrosCusto]);
  const categoriaOpts = useMemo(() => [...categorias].sort((a, b) => a.localeCompare(b, "pt-BR")).map((c) => ({ value: c, label: c })), [categorias]);
  const empresaConsulta = empresaDaConsulta(escopoFinanceiro, isMaster, text(empresa?.["id"]), text(pick(usuario ?? {}, ["empresa_id", "id_empresa", "empresaid"])));

  const acharFornecedor = (desc: string) => {
    const d = norm(limparDescricao(desc));
    if (d.length < 4) return "";
    const p = parceiros.find((x) => x["is_fornecedor"] === true && [x["nome_fantasia"], x["razao_social"]].some((n) => {
      const k = norm(text(n)); return k.length >= 4 && (d.includes(k) || k.includes(d.slice(0, 8)));
    }));
    return p ? text(rowId(p)) : "";
  };

  const enviar = async (file: File) => {
    if (file.type !== "application/pdf") return void toast.error("Envie o arquivo PDF da fatura.");
    if (file.size > 15 * 1024 * 1024) return void toast.error("PDF muito grande (máx. 15 MB).");
    setEtapa("lendo");
    try {
      let r: { vencimento: string | null; total: number | null; itens: ItemFaturaLido[]; erro?: string } = lerTextoFatura(await textoDoPdf(file));
      if (!r.itens.length) {
        // Layout desconhecido: tenta a leitura por IA.
        const path = `faturas/${crypto.randomUUID()}.pdf`;
        const { error } = await supabase.storage.from("chat_media").upload(path, file, { contentType: "application/pdf" });
        if (error) throw error;
        const url = supabase.storage.from("chat_media").getPublicUrl(path).data.publicUrl;
        r = await ler({ data: { url } });
      }
      if (r.erro || !r.itens.length) { setEtapa("arquivo"); return void toast.error(r.erro ? "Não reconhecemos o formato desta fatura." : "Nenhuma compra encontrada no PDF."); }
      const vencimento = r.vencimento ?? "";
      // Compras já lançadas nesta fatura (mesmo vencimento) não entram de novo.
      const existentes: Row[] = [];
      if (vencimento && cartoes.length) {
        for (let de = 0; ; de += 1000) {
          const { data: lote, error } = await supabase.rpc("fn_financeiro_cartao_fatura_existentes" as never,
            { p_empresa_id: empresaConsulta, p_vencimento: vencimento } as never).range(de, de + 999);
          if (error) throw new Error("Não foi possível verificar compras já importadas. Execute o script conectcon-cartoes-painel.sql e tente novamente.");
          const rows = (lote ?? []) as Row[];
          existentes.push(...rows);
          if (rows.length < 1000) break;
        }
      }
      const ja = new Set(((existentes ?? []) as Row[]).map((t) => `${text(t["cartao_id"])}|${chaveItem(text(t["descricao"]).replace(/\s*\(\d+\/\d+\)\s*$/, ""), Number(t["valor"]), Number(t["parcela_n"]) || 1)}`));
      setVenc(vencimento); setTotalPdf(r.total);
      const finais = r.itens.map((i) => cartaoDaFatura(cartoes, i.final4)).filter(Boolean) as Row[];
      const titularDe = (c: Row) => text(c["cartao_titular_id"]) || text(rowId(c));
      const principal = finais[0] ? titularDe(finais[0]) : (cartoes.length === 1 ? text(rowId(cartoes[0]!)) : "");
      setCartaoFat(principal);
      const somaLida = round2(r.itens.filter((i) => ehDespesa(i)).reduce((s, i) => s + i.valor, 0));
      setValorFat(String(r.total ?? somaLida).replace(".", ","));
      const grupo = new Set(cartoes.filter((c) => principal && titularDe(c) === principal).map((c) => text(rowId(c))));
      setJaExiste(existentes.filter((t) => grupo.has(text(t["cartao_id"]))).length);
      setLinhas(r.itens.map((i, id) => {
        const c = cartaoDaFatura(cartoes, i.final4);
        const cartao_id = c ? text(rowId(c)) : "";
        const jaLancado = ja.has(`${cartao_id}|${chaveItem(i.descricao, i.valor, i.parcela ?? 1)}`);
        return { ...i, id, cartao_id, categoria: "", centro_id: "", texto: descricaoCartao(i.descricao), parceiro_id: acharFornecedor(i.descricao), jaLancado, marcado: (ehDespesa(i) || ehCreditoFatura(i)) && !jaLancado && !i.foraDoTotal };
      }));
      setEtapa("revisar");
    } catch (e) { setEtapa("arquivo"); toast.error(erroFinanceiro(e)); }
  };

  const up = (id: number, p: Partial<Linha>) => setLinhas((l) => l.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const estornosCasados = useMemo(() => identificarEstornosCasados(linhas), [linhas]);
  const paresPorLinha = new Map(estornosCasados.flatMap((p, n) => [...p.compras, p.credito].map((i) => [i, { ...p, numero: n + 1 }] as const)));
  const [somenteCasados, setSomenteCasados] = useState(false);
  const marcadas = linhas.filter((l) => l.marcado);
  const somaMarcadas = round2(marcadas.reduce((s, l) => s + (ehCreditoFatura(l) ? -l.valor : l.valor), 0));
  const somaDespesas = totalLiquidoFatura(linhas);
  const conciliada = totalPdf !== null && Math.abs(somaDespesas - totalPdf) < 0.05;
  const semCartao = marcadas.filter((l) => !l.cartao_id).length;
  // Prévia do que a aprovação cria: parcelas desta fatura, futuras e (se pedido) as anteriores já pagas.
  const previa = useMemo(() => {
    const todas = marcadas.flatMap((l) => lancamentosDaLinha(l, l.texto, venc || "2000-01-01", lancarAnteriores));
    return { total: todas.length, futuras: todas.filter((p) => !p.pago && !p.credito && p.vencimento > (venc || "")).length,
      anteriores: todas.filter((p) => p.pago).length, passadas: marcadas.reduce((s, l) => s + (ehCreditoFatura(l) ? 0 : parcelasJaPassadas(l)), 0) };
  }, [marcadas, venc, lancarAnteriores]);

  const salvarConsolidada = async () => {
    if (!venc) return void toast.error("Informe o vencimento da fatura.");
    const valor = round2(Number(valorFat.replace(/\./g, "").replace(",", ".")));
    if (!(valor > 0)) return void toast.error("Informe o total a pagar da fatura.");
    if (!cartaoFat) return void toast.error("Escolha o cartão da fatura.");
    if (!fornPadrao) return void toast.error("Escolha o fornecedor (ex.: o banco do cartão).");
    if (jaExiste > 0 && !await confirmar({ title: "Já existem lançamentos nesta fatura", description: `Há ${jaExiste} lançamento(s) deste cartão com vencimento ${formatDate(venc)}. Lançar a fatura única pode duplicar o valor. Continuar?`, confirmText: "Lançar mesmo assim", destructive: true })) return;
    const cartao = cartoes.find((c) => text(rowId(c)) === cartaoFat);
    setSalvando(true);
    const emp = isMaster && empresa ? rowId(empresa) : empresaId;
    const { error } = await supabase.from("financeiro_titulos").insert({
      tipo: "pagar", empresa_id: emp, origem_tipo: "manual", parcela_n: 1,
      descricao: `Fatura ${text(cartao?.["descricao"]) || "cartão"} — venc. ${formatDate(venc)}`,
      parceiro_id: fornPadrao, categoria: categoriaFat || null,
      conta_bancaria_id: cartao?.["conta_bancaria_id"] ?? null, cartao_id: cartaoFat, forma_pagamento: "Cartão de crédito",
      data_compra: venc, data_competencia: venc, vencimento: venc, valor, status: "aberto",
    } as never);
    setSalvando(false);
    if (error) return void toast.error(erroFinanceiro(error));
    toast.success(`Fatura de ${formatBRL(valor)} lançada em ${formatDate(venc)}.`);
    onSaved(); onClose();
  };

  const salvar = async () => {
    if (modo === "consolidada") return salvarConsolidada();
    if (!venc) return void toast.error("Informe o vencimento da fatura.");
    if (!marcadas.length) return void toast.error("Marque ao menos uma compra.");
    if (semCartao) return void toast.error(`${semCartao} compra(s) sem cartão. Cadastre o cartão em Bancos ou escolha na linha.`);
    if (marcadas.some((l) => !(l.parceiro_id || fornPadrao))) return void toast.error("Escolha o fornecedor padrão ou o fornecedor de cada compra.");
    setSalvando(true);
    const emp = isMaster && empresa ? rowId(empresa) : empresaId;
    // Grupo = cartão titular: adicionais e virtuais do mesmo limite compartilham a chave e a fatura.
    const titularDe = (id: string) => { const c = cartoes.find((x) => text(rowId(x)) === id); return c ? text(c["cartao_titular_id"]) || id : id; };
    const chaves = new Map<number, string>();
    const porGrupo = new Map<string, Linha[]>();
    for (const l of linhas) { const g = titularDe(l.cartao_id); porGrupo.set(g, [...(porGrupo.get(g) ?? []), l]); }
    for (const [g, ls] of porGrupo) chavesImportacao(g, ls).forEach((k, i) => chaves.set(ls[i]!.id, k));
    const lote = marcadas.flatMap((l) => {
      const cartao = cartoes.find((c) => text(rowId(c)) === l.cartao_id);
      const comum = { tipo: "pagar", empresa_id: emp, origem_tipo: "manual", parceiro_id: l.parceiro_id || fornPadrao, categoria: l.categoria || null,
        centro_custo_id: l.centro_id || centroPadrao || null,
        conta_bancaria_id: cartao?.["conta_bancaria_id"] ?? null, cartao_id: l.cartao_id, forma_pagamento: "Cartão de crédito",
        // Competência = dia da compra (resultado do projeto); vencimento = fatura (caixa).
        data_compra: l.data ?? venc, data_competencia: l.data ?? venc };
      const serie = !ehCreditoFatura(l) && !l.antecipada && (l.de ?? 1) > 1 ? crypto.randomUUID() : null;
      return lancamentosDaLinha(l, l.texto, venc, lancarAnteriores).map((p) => ({ ...comum, origem_id: serie, parcela_n: p.parcela_n,
        descricao: p.descricao, vencimento: p.vencimento, valor: p.valor,
        ...(p.pago ? { status: "pago", pago_em: p.vencimento, valor_pago: p.valor } : { status: "aberto" }),
        chave_importacao: chaveParcela(chaves.get(l.id)!, p.parcela_n) }));
    });
    const resumo = [`${marcadas.length} compra(s), ${formatBRL(somaMarcadas)} nesta fatura de ${formatDate(venc)}.`,
      previa.futuras ? `${previa.futuras} parcela(s) futura(s) entram nas próximas faturas.` : "",
      previa.anteriores ? `${previa.anteriores} parcela(s) de meses anteriores entram como pagas.`
        : previa.passadas ? `${previa.passadas} parcela(s) de meses anteriores não serão lançadas.` : ""].filter(Boolean).join(" ");
    if (!await confirmar({ title: "Aprovar e efetivar os lançamentos?", description: resumo, confirmText: "Aprovar e lançar" })) { setSalvando(false); return; }
    // Índice único (empresa_id, chave_importacao): parcelas já provisionadas por faturas anteriores são ignoradas.
    const { data: novos, error } = await supabase.from("financeiro_titulos")
      .upsert(lote as never, { onConflict: "empresa_id,chave_importacao", ignoreDuplicates: true }).select("id");
    setSalvando(false);
    if (error) return void toast.error(/chave_importacao/.test(error.message) ? "Execute o script conectcon-cartao-chave-importacao.sql e tente de novo." : erroFinanceiro(error));
    const n = (novos ?? []).length;
    toast.success(`${n} lançamento(s) criado(s)${lote.length - n > 0 ? `, ${lote.length - n} já existiam e foram ignorados` : ""}.`);
    onSaved(); onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !salvando && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-6xl overflow-x-hidden overflow-y-auto [&>*]:min-w-0">
        <DialogHeader><DialogTitle>{etapa === "revisar" ? "Conferir e aprovar a fatura do cartão" : "Importar fatura do cartão (PDF)"}</DialogTitle></DialogHeader>
        {etapa !== "revisar" ? (
          <label className={cn("flex cursor-pointer flex-col items-center gap-3 rounded-lg border-2 border-dashed p-10 text-center", etapa === "lendo" && "pointer-events-none opacity-70")}>
            {etapa === "lendo" ? <Loader2 className="text-primary h-10 w-10 animate-spin" /> : <FileUp className="text-primary h-10 w-10" />}
            <p className="font-medium">{etapa === "lendo" ? "Lendo a fatura… pode levar até 1 minuto." : "Clique para escolher o PDF da fatura"}</p>
            <p className="text-muted-foreground text-sm">Funciona com faturas de qualquer banco. Você confere tudo antes de lançar.</p>
            <input type="file" accept="application/pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void enviar(f); }} />
          </label>
        ) : (<>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1"><Label htmlFor="imp-venc">Vencimento da fatura</Label><Input id="imp-venc" type="date" value={venc} onChange={(e) => setVenc(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="imp-forn">Fornecedor padrão</Label>
              <SearchSelect id="imp-forn" value={fornPadrao} options={fornecedores} placeholder="Para as compras sem fornecedor" onChange={setFornPadrao} /></div>
            <div className="space-y-1"><Label htmlFor="imp-centro">Centro de custo / projeto padrão</Label>
              <SearchSelect id="imp-centro" value={centroPadrao} options={centroOpts} placeholder="Para as compras sem centro" onChange={setCentroPadrao} /></div>
            <div className={cn("rounded-lg border p-2 text-sm", conciliada ? "border-success/40 bg-success/10" : "border-warning/40 bg-warning/10")}>
              <p>PDF: <strong className="tabular-nums">{totalPdf !== null ? formatBRL(totalPdf) : "—"}</strong></p>
              <p>Lido: <strong className="tabular-nums">{formatBRL(somaDespesas)}</strong></p>
              <p className="text-xs font-semibold">{conciliada ? "Fatura 100% conciliada" : "Diferença — confira as linhas"}</p>
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Como lançar">
            {([["detalhada", "Compra por compra (recomendado)", "Cada compra vira um lançamento [CC] com fornecedor e projeto próprios; créditos abatem a fatura e nada duplica."],
              ["consolidada", "Fatura única", "1 lançamento com o total a pagar, sem itens nem parcelas futuras."]] as const).map(([v, t, d]) => (
              <button key={v} type="button" role="radio" aria-checked={modo === v} onClick={() => setModo(v)}
                className={cn("rounded-lg border p-3 text-left text-sm", modo === v ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted")}>
                <p className="font-medium">{t}</p><p className="text-muted-foreground text-xs">{d}</p></button>))}
          </div>
          {modo === "consolidada" ? (
            <div className="space-y-3 rounded-lg border p-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1"><Label>Cartão da fatura</Label>
                  <SearchSelect value={cartaoFat} options={cartaoOpts} placeholder="Escolha o cartão" onChange={setCartaoFat} /></div>
                <div className="space-y-1"><Label htmlFor="imp-total">Total a pagar (R$)</Label>
                  <Input id="imp-total" inputMode="decimal" value={valorFat} onChange={(e) => setValorFat(e.target.value)} /></div>
                <div className="space-y-1"><Label>Categoria</Label>
                  <Select value={categoriaFat} onValueChange={setCategoriaFat}><SelectTrigger><SelectValue placeholder="Categoria" /></SelectTrigger>
                    <SelectContent>{[...categorias].sort((a, b) => a.localeCompare(b)).map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></div>
              </div>
              <p className="text-muted-foreground text-xs">Use o "Total a pagar" da fatura (já com antecipações e créditos descontados). Todos os cartões adicionais entram neste único lançamento; nenhuma parcela anterior ou futura é criada.</p>
              {jaExiste > 0 && <p className="text-warning text-sm">Atenção: já existem {jaExiste} lançamento(s) deste cartão com este vencimento. Exclua-os antes para não duplicar.</p>}
              <details className="text-sm"><summary className="cursor-pointer">Ver as {linhas.length} linhas lidas do PDF</summary>
                <ul className="mt-2 max-h-48 space-y-0.5 overflow-auto">{linhas.map((l) => (
                  <li key={l.id} className="flex justify-between gap-2"><span className="min-w-0 truncate">{formatDate(l.data) || "—"} • {limparDescricao(l.descricao)}{l.final4 ? ` • final ${l.final4}` : ""}</span>
                    <span className="shrink-0 tabular-nums">{l.credito ? "+ " : ""}{formatBRL(l.valor)}</span></li>))}</ul></details>
            </div>
          ) : (<>
          <div className="flex items-start gap-3 rounded-lg border p-3">
            <Switch id="imp-anteriores" className="mt-0.5 shrink-0" checked={lancarAnteriores} onCheckedChange={setLancarAnteriores} />
            <div className="min-w-0 text-sm">
              <Label htmlFor="imp-anteriores" className="font-medium">Lançar também as parcelas pagas em meses anteriores?</Label>
              <p className="text-muted-foreground text-xs">{lancarAnteriores
                ? "Sim: as parcelas que já passaram entram em Contas a Pagar como pagas, na data da fatura de cada mês."
                : "Não: entram só a parcela desta fatura e as futuras. As anteriores aparecem como pagas na conta, sem virar lançamento."}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <Checkbox id="imp-todas" checked={linhas.length > 0 && linhas.every((l) => l.marcado || !(ehDespesa(l) || ehCreditoFatura(l)) || l.jaLancado || l.foraDoTotal)}
              onCheckedChange={(x) => setLinhas((l) => l.map((i) => ({ ...i, marcado: !!x && (ehDespesa(i) || ehCreditoFatura(i)) && !i.jaLancado && !i.foraDoTotal })))} />
            <Label htmlFor="imp-todas">Marcar todas as compras ({linhas.length} linhas lidas)</Label>
          </div>
          {(linhas.some((l) => l.foraDoTotal) || linhas.some((l) => l.antecipada)) && (
            <div role="status" className="border-warning/40 bg-warning/10 space-y-1 rounded-lg border p-3 text-sm">
              {linhas.some((l) => l.antecipada) && <p><strong>{linhas.filter((l) => l.antecipada && !l.credito).length} parcela(s) antecipada(s):</strong> o banco cobrou de uma vez as parcelas de uma mesma compra. Elas entram só nesta fatura, sem gerar parcelas futuras.</p>}
              {linhas.some((l) => l.foraDoTotal) && <p><strong>{linhas.filter((l) => l.foraDoTotal).length} crédito(s) internacional(is) de {formatBRL(linhas.filter((l) => l.foraDoTotal).reduce((t, l) => t + l.valor, 0))}</strong> aparecem na fatura, mas o banco não os descontou do total. Ficaram desmarcados para a soma bater com o valor a pagar.</p>}
            </div>
          )}
          <EstornosFaturaAviso pares={estornosCasados} linhas={linhas} somenteCasados={somenteCasados} setSomenteCasados={setSomenteCasados}
            onSelecionar={(ids, marcado) => setLinhas((ls) => ls.map((l, i) => ids.includes(i) ? { ...l, marcado } : l))} />
          <ul className="space-y-2 md:max-h-[46vh] md:overflow-y-auto md:pr-1" aria-label="Compras lidas da fatura">
            {linhas.filter((l) => !somenteCasados || !estornosCasados.length || paresPorLinha.has(l.id)).map((l) => {
              const par = paresPorLinha.get(l.id);
              const passadas = ehCreditoFatura(l) ? 0 : parcelasJaPassadas(l);
              const restantes = ehCreditoFatura(l) ? 0 : parcelasFuturas(l);
              return (
                <li key={l.id} className={cn("bg-card space-y-2 rounded-lg border p-3", par && "border-warning/60 bg-warning/10", !l.marcado && !par && "opacity-60")}>
                  {par && <div className="space-y-1 text-sm"><p className="font-semibold">Par {par.numero} • Estorno correspondente • Possível compra cancelada</p><p>{l.credito ? `Compensa ${par.compras.length} parcelas que somam ${formatBRL(par.valor)} nesta fatura.` : `Correspondente ao crédito de ${formatBRL(par.valor)} nesta fatura.`} {l.marcado ? "Marcada para lançar." : "Não será lançada."}</p></div>}
                  <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
                    <Checkbox className="mt-2.5" checked={l.marcado} onCheckedChange={(x) => up(l.id, { marcado: !!x })} aria-label={`Lançar ${limparDescricao(l.descricao)}`} />
                    <div className="min-w-0 space-y-1">
                      <Input value={l.texto} onChange={(e) => up(l.id, { texto: e.target.value })} onBlur={() => up(l.id, { texto: descricaoCartao(l.texto) })}
                        aria-label="Descrição do lançamento" className="h-10" />
                      <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                        <span className="tabular-nums">Compra em {formatDate(l.data) || "—"}</span>
                        <span>• {l.de ? `Parcela ${l.parcela}/${l.de}` : "À vista"}</span>
                        {l.credito && <span className="bg-muted rounded px-1.5">crédito</span>}
                        {l.origem && <span className="bg-muted rounded px-1.5">internacional • {l.origem}</span>}
                        {l.antecipada && !l.credito && <span className="bg-warning/15 rounded px-1.5">parcela antecipada</span>}
                        {l.jaLancado && <span className="bg-primary/10 text-primary rounded px-1.5">já lançada</span>}
                      </p>
                    </div>
                    <p className="font-semibold whitespace-nowrap tabular-nums max-sm:col-start-2 sm:pt-2 sm:text-right">{l.credito ? "+ " : ""}{formatBRL(l.valor)}</p>
                  </div>
                  {l.foraDoTotal && <p className="text-xs">O banco listou este crédito, mas não o descontou do total desta fatura. Fica desmarcado; marque apenas se quiser lançá-lo mesmo assim.</p>}
                  {l.antecipada && !l.credito && <p className="text-muted-foreground text-xs">O banco cobrou várias parcelas desta compra nesta fatura. Cada uma entra só aqui, sem parcelas futuras.</p>}
                  {(passadas > 0 || restantes > 0) && (
                    <p className="text-muted-foreground text-xs">
                      {passadas > 0 && (lancarAnteriores
                        ? `${passadas} parcela(s) anterior(es) entram como pagas. `
                        : `${passadas} parcela(s) anterior(es) já paga(s): não serão lançadas. `)}
                      {restantes > 0 && `${restantes} parcela(s) futura(s) entram nas próximas faturas.`}
                    </p>
                  )}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="space-y-1"><Label htmlFor={`imp-c-${l.id}`} className="text-xs">Cartão</Label>
                      <SearchSelect id={`imp-c-${l.id}`} value={l.cartao_id} options={cartaoOpts} placeholder={l.final4 ? `final ${l.final4}?` : "Cartão"} onChange={(x) => up(l.id, { cartao_id: x })} /></div>
                    <div className="space-y-1"><Label htmlFor={`imp-f-${l.id}`} className="text-xs">Fornecedor</Label>
                      <SearchSelect id={`imp-f-${l.id}`} value={l.parceiro_id} options={fornecedores} placeholder="Usar o padrão" onChange={(x) => up(l.id, { parceiro_id: x })} /></div>
                    <div className="space-y-1"><Label htmlFor={`imp-p-${l.id}`} className="text-xs">Centro de custo / projeto</Label>
                      <SearchSelect id={`imp-p-${l.id}`} value={l.centro_id} options={centroOpts} placeholder="Usar o padrão" onChange={(x) => up(l.id, { centro_id: x })} /></div>
                    <div className="space-y-1"><Label htmlFor={`imp-g-${l.id}`} className="text-xs">Categoria</Label>
                      <SearchSelect id={`imp-g-${l.id}`} value={l.categoria} options={categoriaOpts} placeholder="Categoria" onChange={(x) => up(l.id, { categoria: x })} /></div>
                  </div>
                </li>
              );
            })}
          </ul>
          </>)}
        </>)}
        <DialogFooter className="items-center gap-2">
          {etapa === "revisar" && modo === "detalhada" && <p className="mr-auto text-sm">{marcadas.length} compra(s) • <strong className="tabular-nums">{formatBRL(somaMarcadas)}</strong> nesta fatura
            {previa.futuras > 0 && <> • {previa.futuras} parcela(s) futura(s)</>}{previa.anteriores > 0 && <> • {previa.anteriores} anterior(es) como paga(s)</>}</p>}
          <Button variant="outline" disabled={salvando} onClick={onClose}>Cancelar</Button>
          {etapa === "revisar" && <Button disabled={salvando} onClick={() => void salvar()}>{salvando ? "Lançando…" : modo === "consolidada" ? "Lançar fatura única" : `Aprovar e lançar ${marcadas.length} compra(s)`}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
