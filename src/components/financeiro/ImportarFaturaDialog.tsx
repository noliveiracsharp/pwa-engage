import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { FileUp, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useAudit } from "@/lib/audit";
import { rowId, text } from "@/lib/crud";
import { formatBRL, formatDate, round2 } from "@/lib/orcamentos";
import { erroFinanceiro } from "@/lib/financeiro-db";
import { lerFaturaCartao } from "@/lib/fatura-importacao.functions";
import { lerTextoFatura, chaveItem, ehDespesa, ehCreditoFatura, totalLiquidoFatura, chavesImportacao, chaveParcela, limparDescricao, parcelasDaLinha, type ItemFaturaLido } from "@/lib/fatura-importacao";
import type { Row } from "@/lib/row";
import { cn } from "@/lib/utils";
import { cartaoDaFatura } from "@/lib/cartoes-painel";
import { empresaDaConsulta } from "@/lib/financeiro-contexto";
import { pick } from "@/lib/row";
import { confirmar } from "@/components/layout/DialogoGlobal";

type Linha = ItemFaturaLido & { id: number; marcado: boolean; cartao_id: string; categoria: string; parceiro_id: string; jaLancado: boolean };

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

export function ImportarFaturaDialog({ cartoes, parceiros, categorias, onClose, onSaved }: {
  cartoes: Row[]; parceiros: Row[]; categorias: string[]; onClose: () => void; onSaved: () => void;
}) {
  const ler = useServerFn(lerFaturaCartao);
  const { isMaster, empresa, usuario, escopoFinanceiro } = useAuth();
  const { empresaId } = useAudit();
  const [etapa, setEtapa] = useState<"arquivo" | "lendo" | "revisar">("arquivo");
  const [venc, setVenc] = useState("");
  const [totalPdf, setTotalPdf] = useState<number | null>(null);
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [fornPadrao, setFornPadrao] = useState("");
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
        return { ...i, id, cartao_id, categoria: "", parceiro_id: acharFornecedor(i.descricao), jaLancado, marcado: (ehDespesa(i) || ehCreditoFatura(i)) && !jaLancado };
      }));
      setEtapa("revisar");
    } catch (e) { setEtapa("arquivo"); toast.error(erroFinanceiro(e)); }
  };

  const up = (id: number, p: Partial<Linha>) => setLinhas((l) => l.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const marcadas = linhas.filter((l) => l.marcado);
  const somaMarcadas = round2(marcadas.reduce((s, l) => s + (ehCreditoFatura(l) ? -l.valor : l.valor), 0));
  const somaDespesas = totalLiquidoFatura(linhas);
  const conciliada = totalPdf !== null && Math.abs(somaDespesas - totalPdf) < 0.05;
  const semCartao = marcadas.filter((l) => !l.cartao_id).length;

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
      const desc = limparDescricao(l.descricao);
      const cartao = cartoes.find((c) => text(rowId(c)) === l.cartao_id);
      const comum = { tipo: "pagar", empresa_id: emp, origem_tipo: "manual", parceiro_id: l.parceiro_id || fornPadrao, categoria: l.categoria || null,
        conta_bancaria_id: cartao?.["conta_bancaria_id"] ?? null, cartao_id: l.cartao_id, forma_pagamento: "Cartão de crédito",
        data_compra: l.data ?? venc, data_competencia: l.data ?? venc, status: "aberto" };
      if (ehCreditoFatura(l)) return [{ ...comum, origem_id: null, parcela_n: 1, descricao: `Crédito: ${desc}`, vencimento: venc, valor: -l.valor, chave_importacao: chaveParcela(chaves.get(l.id)!, 1) }];
      // Só a parcela atual e as futuras: nada antes do mês importado.
      const serie = (l.de ?? 1) > 1 ? crypto.randomUUID() : null;
      return parcelasDaLinha(l, venc, false).map((p) => ({ ...comum, origem_id: serie, parcela_n: p.n,
        descricao: p.total > 1 ? `${desc} (${p.n}/${p.total})` : desc, vencimento: p.vencimento, valor: p.valor,
        chave_importacao: chaveParcela(chaves.get(l.id)!, p.n) }));
    });
    // Índice único (empresa_id, chave_importacao): parcelas já provisionadas por faturas anteriores são ignoradas.
    const { data: novos, error } = await supabase.from("financeiro_titulos")
      .upsert(lote as never, { onConflict: "empresa_id,chave_importacao", ignoreDuplicates: true }).select("id");
    setSalvando(false);
    if (error) return void toast.error(/chave_importacao/.test(error.message) ? "Execute o script conectcon-cartao-chave-importacao.sql e tente de novo." : erroFinanceiro(error));
    const n = (novos ?? []).length;
    toast.success(`${n} lançamento(s) criados${lote.length - n > 0 ? `, ${lote.length - n} já existiam e foram ignorados` : ""}.`);
    onSaved(); onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !salvando && onClose()}>
      <DialogContent className="max-w-6xl">
        <DialogHeader><DialogTitle>Importar fatura do cartão (PDF)</DialogTitle></DialogHeader>
        {etapa !== "revisar" ? (
          <label className={cn("flex cursor-pointer flex-col items-center gap-3 rounded-lg border-2 border-dashed p-10 text-center", etapa === "lendo" && "pointer-events-none opacity-70")}>
            {etapa === "lendo" ? <Loader2 className="text-primary h-10 w-10 animate-spin" /> : <FileUp className="text-primary h-10 w-10" />}
            <p className="font-medium">{etapa === "lendo" ? "Lendo a fatura… pode levar até 1 minuto." : "Clique para escolher o PDF da fatura"}</p>
            <p className="text-muted-foreground text-sm">Funciona com faturas de qualquer banco. Você confere tudo antes de lançar.</p>
            <input type="file" accept="application/pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void enviar(f); }} />
          </label>
        ) : (<>
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="space-y-1"><Label>Vencimento da fatura</Label><Input type="date" value={venc} onChange={(e) => setVenc(e.target.value)} /></div>
            <div className="space-y-1 sm:col-span-2"><Label>Fornecedor padrão (quando a linha não tiver)</Label>
              <SearchSelect value={fornPadrao} options={fornecedores} placeholder="Escolha o fornecedor" onChange={setFornPadrao} /></div>
            <div className={cn("rounded-lg border p-2 text-sm", conciliada ? "border-success/40 bg-success/10" : "border-warning/40 bg-warning/10")}>
              <p>PDF: <strong className="tabular-nums">{totalPdf !== null ? formatBRL(totalPdf) : "—"}</strong></p>
              <p>Lido: <strong className="tabular-nums">{formatBRL(somaDespesas)}</strong></p>
              <p className="text-xs font-semibold">{conciliada ? "Fatura 100% conciliada" : "Diferença — confira as linhas"}</p>
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Como lançar">
            {([["detalhada", "Compra por compra (recomendado)", "Cada compra e as parcelas futuras entram no fluxo de caixa; créditos abatem a fatura e nada duplica."],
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
          <div className="max-h-[50vh] overflow-auto rounded border">
            <table className="w-full text-sm">
              <thead className="bg-muted sticky top-0 z-10"><tr className="text-left">
                <th className="p-2"><Checkbox checked={linhas.length > 0 && linhas.every((l) => l.marcado || !ehDespesa(l) || l.jaLancado)}
                  onCheckedChange={(x) => setLinhas((l) => l.map((i) => ({ ...i, marcado: !!x && ehDespesa(i) && !i.jaLancado })))} aria-label="Marcar todas" /></th>
                <th className="p-2">Compra</th><th className="p-2">Descrição</th><th className="p-2">Parcela</th><th className="p-2">Cartão</th>
                <th className="p-2">Fornecedor</th><th className="p-2">Categoria</th><th className="p-2 text-right">Valor</th></tr></thead>
              <tbody>
                {linhas.map((l) => (
                  <tr key={l.id} className={cn("border-t", !l.marcado && "opacity-60")}>
                    <td className="p-2"><Checkbox checked={l.marcado} onCheckedChange={(x) => up(l.id, { marcado: !!x })} aria-label="Lançar" /></td>
                    <td className="p-2 whitespace-nowrap tabular-nums">{formatDate(l.data) || "—"}</td>
                    <td className="p-2">{limparDescricao(l.descricao)}
                      {l.credito && <span className="ml-1 rounded bg-muted px-1.5 text-[10px]">crédito</span>}
                      {l.jaLancado && <span className="bg-primary/10 text-primary ml-1 rounded px-1.5 text-[10px]">já lançada</span>}</td>
                    <td className="p-2 whitespace-nowrap">{l.de ? `${l.parcela}/${l.de}` : "à vista"}</td>
                    <td className="min-w-40 p-2"><SearchSelect value={l.cartao_id} options={cartaoOpts} placeholder={l.final4 ? `final ${l.final4}?` : "Cartão"} onChange={(x) => up(l.id, { cartao_id: x })} /></td>
                    <td className="min-w-44 p-2"><SearchSelect value={l.parceiro_id} options={fornecedores} placeholder="Padrão" onChange={(x) => up(l.id, { parceiro_id: x })} /></td>
                    <td className="min-w-36 p-2"><Select value={l.categoria} onValueChange={(x) => up(l.id, { categoria: x })}>
                      <SelectTrigger><SelectValue placeholder="Categoria" /></SelectTrigger>
                      <SelectContent>{[...categorias].sort((a, b) => a.localeCompare(b)).map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></td>
                    <td className="p-2 text-right font-medium whitespace-nowrap tabular-nums">{l.credito ? "+ " : ""}{formatBRL(l.valor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>)}
        </>)}
        <DialogFooter className="items-center gap-2">
          {etapa === "revisar" && modo === "detalhada" && <p className="mr-auto text-sm">{marcadas.length} compra(s) • <strong className="tabular-nums">{formatBRL(somaMarcadas)}</strong> nesta fatura</p>}
          <Button variant="outline" disabled={salvando} onClick={onClose}>Cancelar</Button>
          {etapa === "revisar" && <Button disabled={salvando} onClick={() => void salvar()}>{salvando ? "Lançando…" : modo === "consolidada" ? "Lançar fatura única" : `Lançar ${marcadas.length} compras`}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
