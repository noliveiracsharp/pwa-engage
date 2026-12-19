import { consultaPorProcedure } from "@/lib/consulta-rpc";
import { useMemo, useState } from "react";
import { CartaoIndicador, COR_SITUACAO, FaixaIndicadores } from "@/components/layout/FaixaIndicadores";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ShoppingCart, Bell, Check, X, ArrowLeftRight, Package, Pencil, Plus, Search, Trash2, Warehouse } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { confirmar, perguntar } from "@/components/layout/DialogoGlobal";
import {
  CATEGORIAS_ESTOQUE, SITUACAO_ESTOQUE, faltaParaComprar, mensagemFaltaEstoque, TIPOS_MOV_COND, UNIDADES_ESTOQUE, custoMateriais, saldoItem, situacaoEstoque, tipoMovCond, validarMovimento,
} from "@/lib/cond-estoque";
import type { Row } from "@/lib/row";
import { cn } from "@/lib/utils";
import { AcaoIcone } from "./AcaoIcone";
import { criarEnvioWhatsappCondominio } from "@/lib/cond-manutencoes-envio";
import { destinatariosAviso } from "@/lib/cond-manutencoes";
import { s, useCondRows } from "./cond-data";
import { tabelaLeitura } from "@/lib/procedures-lista";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
type Perms = { canCreate: boolean; canUpdate: boolean; canDelete: boolean };
const T = ["cond_estoque_itens", "cond_estoque_locais", "cond_estoque_movimentacoes"];
const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const alfa = <X extends { label: string }>(l: X[]) => [...l].sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
export const qtdBr = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const num = (t: string) => Number(t.replace(/\./g, "").replace(",", ".")) || 0;
const catLabel = (v: unknown) => CATEGORIAS_ESTOQUE.find((c) => c.value === v)?.label ?? "Outros";
const LOCAIS_PADRAO = ["Almoxarifado / Zeladoria", "Casa de máquinas", "Depósito da piscina", "Portaria"];

export function useEstoqueCond(condominioId: string) {
  const qc = useQueryClient();
  const itens = useCondRows("cond_estoque_itens", "condominio_id", condominioId).data ?? [];
  const locais = useCondRows("cond_estoque_locais", "condominio_id", condominioId).data ?? [];
  const movs = useCondRows("cond_estoque_movimentacoes", "condominio_id", condominioId).data ?? [];
  const invalidar = () => T.forEach((t) => qc.invalidateQueries({ queryKey: ["cond", t] }));
  return { itens, locais, movs, invalidar };
}

function Pill({ m }: { m: { label: string; cls: string } }) {
  return <span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium", m.cls)}>{m.label}</span>;
}
function Campo({ id, label, children, className }: { id: string; label: string; children: React.ReactNode; className?: string }) {
  return <div className={cn("space-y-1.5", className)}><Label htmlFor={id}>{label}</Label>{children}</div>;
}
function Rodape({ onCancel, salvando }: { onCancel: () => void; salvando: boolean }) {
  return (
    <div className="sticky bottom-0 mt-auto flex justify-end gap-2 border-t bg-background p-4">
      <Button type="button" variant="outline" onClick={onCancel}>Cancelar</Button>
      <Button type="submit" disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</Button>
    </div>
  );
}

/* ------------------------------- Aba Estoque & Insumos ------------------------------- */

export function EstoqueCond({ condominioId, perms }: { condominioId: string; perms: Perms }) {
  const est = useEstoqueCond(condominioId);
  const { itens, locais, movs, invalidar } = est;
  const [visao, setVisao] = useState<"saldos" | "movs" | "locais" | "compras">("saldos");
  const [busca, setBusca] = useState("");
  const [local, setLocal] = useState("");
  const [sit, setSit] = useState("");
  const [item, setItem] = useState<Row | null>(null);
  const [mov, setMov] = useState<Row | null>(null);

  const linhas = useMemo(() => itens.map((i) => {
    const saldo = saldoItem(movs, s(i["id"]), local || undefined);
    const situacao = situacaoEstoque(saldo, Number(i["estoque_minimo"] ?? 0));
    return { i, saldo, situacao };
  }).filter((l) => (!sit || l.situacao === sit) && norm([l.i["nome"], l.i["codigo"], catLabel(l.i["categoria"])].map(s).join(" ")).includes(norm(busca)))
    .sort((a, b) => s(a.i["nome"]).localeCompare(s(b.i["nome"]), "pt-BR")), [itens, movs, local, sit, busca]);
  const repor = itens.filter((i) => ["abaixo", "zerado"].includes(situacaoEstoque(saldoItem(movs, s(i["id"])), Number(i["estoque_minimo"] ?? 0))) && Number(i["estoque_minimo"] ?? 0) > 0).length;
  const valorTotal = itens.reduce((t, i) => t + Math.max(0, saldoItem(movs, s(i["id"]))) * Number(i["custo_unitario"] ?? 0), 0);

  const criarLocaisPadrao = async () => {
    const { error } = await db.from("cond_estoque_locais").insert(LOCAIS_PADRAO.map((nome) => ({ condominio_id: condominioId, nome })));
    if (error) return void toast.error(error.message);
    toast.success("Locais criados."); invalidar();
  };

  return (
    <section className="space-y-4">
      <FaixaIndicadores rotulo="Resumo do estoque" className="sm:grid-cols-3">
        <CartaoIndicador rotulo="Itens cadastrados" valor={itens.length} cor={COR_SITUACAO.destaque} />
        <CartaoIndicador rotulo="Precisam de reposição" valor={repor} alerta={repor > 0} cor={repor ? COR_SITUACAO.vermelho : COR_SITUACAO.verde} sub={repor ? "Abaixo do mínimo" : "Tudo abastecido"} />
        <CartaoIndicador rotulo="Valor em estoque" valor={brl(valorTotal)} cor={COR_SITUACAO.neutro} />
      </FaixaIndicadores>
      <div role="tablist" aria-label="Visões do estoque" className="flex flex-wrap gap-1">
        {([["saldos", "Saldos & itens"], ["movs", "Movimentações"], ["locais", "Locais"], ["compras", "Compras & avisos"]] as const).map(([k, l]) => (
          <Button key={k} role="tab" aria-selected={visao === k} size="sm" variant={visao === k ? "default" : "outline"} onClick={() => setVisao(k)}>{l}</Button>
        ))}
      </div>

      {!locais.length && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed p-4 text-sm">
          <Warehouse className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-40 flex-1">Cadastre onde os materiais ficam guardados antes de lançar entradas.</span>
          {perms.canCreate && <Button size="sm" onClick={() => void criarLocaisPadrao()}>Criar locais sugeridos</Button>}
        </div>
      )}

      {visao === "saldos" && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:max-w-xs">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input aria-label="Buscar" placeholder="Item, código, categoria…" value={busca} onChange={(e) => setBusca(e.target.value)} className="pl-9" />
            </div>
            <SearchSelect value={local} onChange={setLocal} placeholder="Todos os locais" options={alfa(locais.map((l) => ({ value: s(l["id"]), label: s(l["nome"]) })))} className="w-48" />
            <SearchSelect value={sit} onChange={setSit} placeholder="Todas as situações" options={alfa(Object.entries(SITUACAO_ESTOQUE).map(([value, m]) => ({ value, label: m.label })))} className="w-48" />
            <div className="ml-auto flex gap-2">
              {perms.canCreate && <Button variant="outline" disabled={!itens.length || !locais.length} onClick={() => setMov({})}><ArrowLeftRight className="size-4" /> Movimentação</Button>}
              {perms.canCreate && <Button onClick={() => setItem({})}><Plus className="size-4" /> Novo item</Button>}
            </div>
          </div>
          {!linhas.length ? <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Nenhum item. Cadastre lâmpadas, produtos de limpeza, cloro, pilhas…</p> : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="p-2">Item</th><th className="p-2">Categoria</th><th className="p-2 text-right">Saldo</th><th className="p-2 text-right">Mínimo</th><th className="p-2 text-right">Custo un.</th><th className="p-2">Situação</th><th className="p-2 text-right">Ações</th></tr></thead>
                <tbody>{linhas.map(({ i, saldo, situacao }) => (
                  <tr key={s(i["id"])} className="border-t">
                    <td className="p-2 font-medium">{s(i["nome"])}{i["codigo"] ? <span className="ml-1 text-xs text-muted-foreground">({s(i["codigo"])})</span> : null}</td>
                    <td className="p-2">{catLabel(i["categoria"])}</td>
                    <td className="p-2 text-right tabular-nums">{qtdBr(saldo)} {s(i["unidade"])}</td>
                    <td className="p-2 text-right tabular-nums">{qtdBr(Number(i["estoque_minimo"] ?? 0))}</td>
                    <td className="p-2 text-right tabular-nums">{i["custo_unitario"] != null ? brl(Number(i["custo_unitario"])) : "—"}</td>
                    <td className="p-2"><Pill m={SITUACAO_ESTOQUE[situacao]} /></td>
                    <td className="p-2"><div className="flex justify-end gap-1">
                      {perms.canCreate && <AcaoIcone titulo="Lançar movimentação" onClick={() => setMov({ item_id: i["id"] })}><ArrowLeftRight className="size-4" /></AcaoIcone>}
                      {perms.canUpdate && <AcaoIcone titulo="Editar item" onClick={() => setItem(i)}><Pencil className="size-4" /></AcaoIcone>}
                    </div></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </>
      )}
      {visao === "movs" && <Movimentacoes {...est} />}
      {visao === "locais" && <Locais condominioId={condominioId} perms={perms} {...est} />}
      {visao === "compras" && <ComprasEstoque condominioId={condominioId} perms={perms} itens={itens} />}
      {item && <ItemSheet condominioId={condominioId} registro={item} onClose={() => setItem(null)} invalidar={invalidar} perms={perms} />}
      {mov && <MovSheet condominioId={condominioId} registro={mov} onClose={() => setMov(null)} {...est} />}
    </section>
  );
}

function Movimentacoes({ itens, locais, movs }: ReturnType<typeof useEstoqueCond>) {
  const [busca, setBusca] = useState("");
  const nItem = new Map(itens.map((i) => [s(i["id"]), i]));
  const nLocal = new Map(locais.map((l) => [s(l["id"]), s(l["nome"])]));
  const lista = movs.filter((m) => norm([nItem.get(s(m["item_id"]))?.["nome"], m["responsavel"], m["documento"], m["observacoes"], tipoMovCond(m["tipo"])?.label].map(s).join(" ")).includes(norm(busca)))
    .sort((a, b) => s(b["dt_movimento"]).localeCompare(s(a["dt_movimento"])));
  return (
    <div className="space-y-2">
      <div className="relative w-full sm:max-w-sm">
        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input aria-label="Buscar" placeholder="Item, tipo, responsável, nota…" value={busca} onChange={(e) => setBusca(e.target.value)} className="pl-9" />
      </div>
      {!lista.length ? <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Nenhuma movimentação.</p> : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="p-2">Data</th><th className="p-2">Tipo</th><th className="p-2">Item</th><th className="p-2 text-right">Qtd.</th><th className="p-2">De → Para</th><th className="p-2">Responsável / doc.</th></tr></thead>
            <tbody>{lista.map((m) => { const it = nItem.get(s(m["item_id"])); const t = tipoMovCond(m["tipo"]); return (
              <tr key={s(m["id"])} className="border-t">
                <td className="p-2 whitespace-nowrap">{new Date(s(m["dt_movimento"])).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</td>
                <td className="p-2">{t?.label ?? s(m["tipo"])}</td>
                <td className="p-2">{s(it?.["nome"]) || "—"}</td>
                <td className={cn("p-2 text-right tabular-nums", t?.origem && !t.destino ? "text-destructive" : t?.destino && !t.origem ? "text-success" : "")}>{t?.origem && !t.destino ? "−" : t?.destino && !t.origem ? "+" : ""}{qtdBr(Number(m["quantidade"]))} {s(it?.["unidade"])}</td>
                <td className="p-2">{nLocal.get(s(m["local_origem_id"])) ?? "—"} → {nLocal.get(s(m["local_destino_id"])) ?? "—"}</td>
                <td className="p-2">{[m["responsavel"], m["documento"]].map(s).filter(Boolean).join(" · ") || "—"}</td>
              </tr>
            ); })}</tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Movimentações não são apagadas. Para corrigir, lance um ajuste de inventário.</p>
    </div>
  );
}

function Locais({ condominioId, perms, locais, movs, invalidar }: { condominioId: string; perms: Perms } & ReturnType<typeof useEstoqueCond>) {
  const [nome, setNome] = useState("");
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nome.trim()) return;
    const { error } = await db.from("cond_estoque_locais").insert({ condominio_id: condominioId, nome: nome.trim() });
    if (error) return void toast.error(error.message);
    setNome(""); invalidar();
  };
  const remover = async (l: Row) => {
    if (movs.some((m) => m["local_origem_id"] === l["id"] || m["local_destino_id"] === l["id"])) return void toast.error("Local com movimentações não pode ser excluído.");
    if (!(await confirmar({ title: "Excluir local", description: `Excluir "${s(l["nome"])}"?`, destructive: true }))) return;
    const { error } = await db.from("cond_estoque_locais").delete().eq("id", l["id"]);
    if (error) return void toast.error(error.message);
    invalidar();
  };
  return (
    <div className="space-y-3">
      {perms.canCreate && (
        <form onSubmit={add} className="flex max-w-md gap-2">
          <Input aria-label="Nome do local" placeholder="Ex.: DML Torre A" value={nome} onChange={(e) => setNome(e.target.value)} />
          <Button type="submit"><Plus className="size-4" /> Adicionar</Button>
        </form>
      )}
      <ul className="grid gap-2 sm:grid-cols-2">{[...locais].sort((a, b) => s(a["nome"]).localeCompare(s(b["nome"]), "pt-BR")).map((l) => (
        <li key={s(l["id"])} className="flex items-center gap-2 rounded-lg border bg-card p-3">
          <Warehouse className="size-4 text-muted-foreground" aria-hidden /><span className="flex-1">{s(l["nome"])}</span>
          {perms.canDelete && <AcaoIcone titulo="Excluir local" destrutivo onClick={() => void remover(l)}><Trash2 className="size-4" /></AcaoIcone>}
        </li>
      ))}</ul>
    </div>
  );
}

function ItemSheet({ condominioId, registro, onClose, invalidar, perms }: { condominioId: string; registro: Row; onClose: () => void; invalidar: () => void; perms: Perms }) {
  const [v, setV] = useState({
    nome: s(registro["nome"]), codigo: s(registro["codigo"]), categoria: s(registro["categoria"]) || "limpeza", unidade: s(registro["unidade"]) || "un",
    minimo: registro["estoque_minimo"] != null ? String(registro["estoque_minimo"]).replace(".", ",") : "", custo: registro["custo_unitario"] != null ? String(registro["custo_unitario"]).replace(".", ",") : "",
    ativo: registro["ativo"] !== false,
  });
  const [salvando, setSalvando] = useState(false);
  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!v.nome.trim()) return void toast.error("Informe o nome do item.");
    setSalvando(true);
    const payload = { condominio_id: condominioId, nome: v.nome.trim(), codigo: v.codigo || null, categoria: v.categoria, unidade: v.unidade, estoque_minimo: num(v.minimo), custo_unitario: v.custo ? num(v.custo) : null, ativo: v.ativo };
    const r = registro["id"] ? await db.from("cond_estoque_itens").update(payload).eq("id", registro["id"]) : await db.from("cond_estoque_itens").insert(payload);
    setSalvando(false);
    if (r.error) return void toast.error(r.error.message);
    toast.success("Item salvo."); invalidar(); onClose();
  };
  const pode = registro["id"] ? perms.canUpdate : perms.canCreate;
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="z-[90] flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-none lg:w-[60vw]">
        <SheetHeader className="border-b p-4"><SheetTitle className="flex items-center gap-2"><Package className="size-5" /> {registro["id"] ? "Editar item" : "Novo item de estoque"}</SheetTitle><SheetDescription>Material de consumo do condomínio (limpeza, elétrica, piscina…).</SheetDescription></SheetHeader>
        <form onSubmit={salvar} className="flex flex-1 flex-col">
          <fieldset disabled={!pode} className="grid gap-4 p-4 sm:grid-cols-2">
            <Campo id="e-nome" label="Nome" className="sm:col-span-2"><Input id="e-nome" value={v.nome} onChange={(e) => setV((o) => ({ ...o, nome: e.target.value }))} placeholder="Ex.: Lâmpada LED tubular 18W" /></Campo>
            <Campo id="e-cat" label="Categoria"><SearchSelect id="e-cat" value={v.categoria} allowClear={false} onChange={(x) => setV((o) => ({ ...o, categoria: x }))} options={alfa(CATEGORIAS_ESTOQUE)} /></Campo>
            <Campo id="e-un" label="Unidade"><SearchSelect id="e-un" value={v.unidade} allowClear={false} onChange={(x) => setV((o) => ({ ...o, unidade: x }))} options={alfa(UNIDADES_ESTOQUE.map((u) => ({ value: u, label: u })))} /></Campo>
            <Campo id="e-min" label="Estoque mínimo"><Input id="e-min" inputMode="decimal" value={v.minimo} onChange={(e) => setV((o) => ({ ...o, minimo: e.target.value }))} placeholder="0" /></Campo>
            <Campo id="e-custo" label="Custo unitário (R$)"><Input id="e-custo" inputMode="decimal" value={v.custo} onChange={(e) => setV((o) => ({ ...o, custo: e.target.value }))} placeholder="0,00" /></Campo>
            <Campo id="e-cod" label="Código (opcional)"><Input id="e-cod" value={v.codigo} onChange={(e) => setV((o) => ({ ...o, codigo: e.target.value }))} /></Campo>
            <div className="flex items-center gap-3 pt-6"><Switch id="e-ativo" checked={v.ativo} onCheckedChange={(x) => setV((o) => ({ ...o, ativo: x }))} /><Label htmlFor="e-ativo">Item ativo</Label></div>
          </fieldset>
          <Rodape onCancel={onClose} salvando={salvando} />
        </form>
      </SheetContent>
    </Sheet>
  );
}

function MovSheet({ condominioId, registro, onClose, itens, locais, movs, invalidar }: { condominioId: string; registro: Row; onClose: () => void } & ReturnType<typeof useEstoqueCond>) {
  const [v, setV] = useState({ tipo: "entrada_compra", item_id: s(registro["item_id"]), origem: "", destino: locais.length === 1 ? s(locais[0]?.["id"]) : "", qtd: "", custo: "", documento: "", responsavel: "", obs: "" });
  const [salvando, setSalvando] = useState(false);
  const t = tipoMovCond(v.tipo);
  const it = itens.find((i) => s(i["id"]) === v.item_id);
  const saldoOrigem = v.item_id && v.origem ? saldoItem(movs, v.item_id, v.origem) : 0;
  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!v.item_id) return void toast.error("Escolha o item.");
    const q = num(v.qtd);
    const erro = validarMovimento({ tipo: v.tipo, quantidade: q, origem: v.origem, destino: v.destino, saldoOrigem });
    if (erro) return void toast.error(erro);
    setSalvando(true);
    const custo = v.custo ? num(v.custo) : it?.["custo_unitario"] != null ? Number(it["custo_unitario"]) : null;
    const { error } = await db.from("cond_estoque_movimentacoes").insert({
      condominio_id: condominioId, item_id: v.item_id, tipo: v.tipo, quantidade: q, custo_unitario: custo,
      local_origem_id: t?.origem ? v.origem : null, local_destino_id: t?.destino ? v.destino : null,
      documento: v.documento || null, responsavel: v.responsavel || null, observacoes: v.obs || null,
    });
    // Compra com custo informado atualiza o custo de referência do item.
    if (!error && v.tipo === "entrada_compra" && v.custo) await db.from("cond_estoque_itens").update({ custo_unitario: num(v.custo) }).eq("id", v.item_id);
    setSalvando(false);
    if (error) return void toast.error(error.message);
    toast.success("Movimentação registrada."); invalidar(); onClose();
  };
  const optLocais = alfa(locais.filter((l) => l["ativo"] !== false).map((l) => ({ value: s(l["id"]), label: s(l["nome"]) })));
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="z-[90] flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-none lg:w-[60vw]">
        <SheetHeader className="border-b p-4"><SheetTitle>Nova movimentação</SheetTitle><SheetDescription>Entrada, saída para consumo, perda ou transferência.</SheetDescription></SheetHeader>
        <form onSubmit={salvar} className="flex flex-1 flex-col">
          <div className="grid gap-4 p-4 sm:grid-cols-2">
            <Campo id="m-tipo" label="Tipo"><SearchSelect id="m-tipo" value={v.tipo} allowClear={false} onChange={(x) => setV((o) => ({ ...o, tipo: x }))} options={alfa(TIPOS_MOV_COND.filter((x) => x.value !== "saida_os"))} /></Campo>
            <Campo id="m-item" label="Item"><SearchSelect id="m-item" value={v.item_id} onChange={(x) => setV((o) => ({ ...o, item_id: x }))} placeholder="Selecione" options={alfa(itens.filter((i) => i["ativo"] !== false).map((i) => ({ value: s(i["id"]), label: `${s(i["nome"])} (${s(i["unidade"])})` })))} /></Campo>
            {t?.origem && <Campo id="m-orig" label={`Sai de${v.item_id && v.origem ? ` · disponível ${qtdBr(saldoOrigem)}` : ""}`}><SearchSelect id="m-orig" value={v.origem} onChange={(x) => setV((o) => ({ ...o, origem: x }))} placeholder="Local" options={optLocais} /></Campo>}
            {t?.destino && <Campo id="m-dest" label="Vai para"><SearchSelect id="m-dest" value={v.destino} onChange={(x) => setV((o) => ({ ...o, destino: x }))} placeholder="Local" options={optLocais} /></Campo>}
            <Campo id="m-qtd" label={`Quantidade${it ? ` (${s(it["unidade"])})` : ""}`}><Input id="m-qtd" inputMode="decimal" value={v.qtd} onChange={(e) => setV((o) => ({ ...o, qtd: e.target.value }))} /></Campo>
            {v.tipo === "entrada_compra" && <Campo id="m-custo" label="Custo unitário (R$)"><Input id="m-custo" inputMode="decimal" value={v.custo} onChange={(e) => setV((o) => ({ ...o, custo: e.target.value }))} placeholder={it?.["custo_unitario"] != null ? String(it["custo_unitario"]).replace(".", ",") : "0,00"} /></Campo>}
            <Campo id="m-resp" label="Responsável / retirado por"><Input id="m-resp" value={v.responsavel} onChange={(e) => setV((o) => ({ ...o, responsavel: e.target.value }))} placeholder="Ex.: Maria (limpeza)" /></Campo>
            <Campo id="m-doc" label="Nota fiscal / documento"><Input id="m-doc" value={v.documento} onChange={(e) => setV((o) => ({ ...o, documento: e.target.value }))} /></Campo>
            <Campo id="m-obs" label="Observações" className="sm:col-span-2"><Textarea id="m-obs" rows={2} value={v.obs} onChange={(e) => setV((o) => ({ ...o, obs: e.target.value }))} /></Campo>
          </div>
          <Rodape onCancel={onClose} salvando={salvando} />
        </form>
      </SheetContent>
    </Sheet>
  );
}

/* ------------------------------- Materiais usados na OS ------------------------------- */

export function MateriaisOs({ condominioId, osId, editavel, nomeCondominio = "", osNumero = "" }: { condominioId: string; osId: string; editavel: boolean; nomeCondominio?: string; osNumero?: string }) {
  const { itens, locais, movs, invalidar } = useEstoqueCond(condominioId);
  const [v, setV] = useState({ item_id: "", local: locais.length === 1 ? s(locais[0]?.["id"]) : "", qtd: "" });
  const [salvando, setSalvando] = useState(false);
  const daOs = movs.filter((m) => s(m["os_id"]) === osId);
  const nItem = new Map(itens.map((i) => [s(i["id"]), i]));
  const total = custoMateriais(daOs);
  const saldo = v.item_id && v.local ? saldoItem(movs, v.item_id, v.local) : 0;

  const lancar = async (tipo: "saida_os" | "devolucao", m?: Row) => {
    const item_id = m ? s(m["item_id"]) : v.item_id;
    const q = m ? Number(m["quantidade"]) : num(v.qtd);
    const loc = m ? s(m["local_origem_id"]) : v.local;
    if (!item_id) return void toast.error("Escolha o material.");
    if (tipo === "saida_os") { const e = validarMovimento({ tipo, quantidade: q, origem: loc, saldoOrigem: saldo }); if (e) return void toast.error(e); }
    else if (!(await confirmar({ title: "Devolver ao estoque", description: "Devolver este material ao estoque e retirar o custo da OS?" }))) return;
    setSalvando(true);
    const it = nItem.get(item_id);
    const { error } = await db.from("cond_estoque_movimentacoes").insert({
      condominio_id: condominioId, item_id, tipo, quantidade: q, os_id: osId,
      custo_unitario: m ? m["custo_unitario"] : it?.["custo_unitario"] ?? null,
      local_origem_id: tipo === "saida_os" ? loc : null, local_destino_id: tipo === "devolucao" ? loc : null,
    });
    setSalvando(false);
    if (error) return void toast.error(error.message);
    if (!m) setV((o) => ({ ...o, item_id: "", qtd: "" }));
    invalidar();
  };

  const qtdPedida = num(v.qtd);
  const falta = v.item_id && v.local ? faltaParaComprar(saldo, qtdPedida) : 0;
  const solicitar = async () => {
    const it = nItem.get(v.item_id);
    if (!it) return void toast.error("Escolha o material.");
    const sugestao = String(falta || qtdPedida || 1).replace(".", ",");
    const resp = await perguntar({ title: "Solicitar compra", description: `Quantidade de ${s(it["nome"])} (${s(it["unidade"])}) a comprar:`, defaultValue: sugestao });
    if (resp == null) return;
    const q = num(String(resp));
    if (q <= 0) return void toast.error("Informe uma quantidade válida.");
    setSalvando(true);
    const { data: u } = await supabase.auth.getUser();
    const solicitante = s(u.user?.user_metadata?.["nome"] ?? u.user?.email ?? "");
    const { error } = await db.from("cond_estoque_solicitacoes").insert({ condominio_id: condominioId, item_id: v.item_id, os_id: osId, quantidade: q, solicitante });
    if (error) { setSalvando(false); return void toast.error(error.message); }
    const enviados = await avisarCompra(condominioId, mensagemFaltaEstoque({ condominio: nomeCondominio, item: s(it["nome"]), unidade: s(it["unidade"]), quantidade: q, osNumero, solicitante }));
    setSalvando(false);
    invalidar();
    toast.success(enviados ? `Solicitação registrada e ${enviados} responsável(is) avisado(s).` : "Solicitação registrada. Ninguém foi avisado: configure o responsável em Estoque → Compras & avisos.");
  };

  // Saídas já devolvidas não exibem novamente o botão de devolver.
  const devolvidas = new Set<string>();
  const linhas = daOs.filter((m) => m["tipo"] === "saida_os").map((m) => {
    const dev = daOs.find((d) => d["tipo"] === "devolucao" && s(d["item_id"]) === s(m["item_id"]) && Number(d["quantidade"]) === Number(m["quantidade"]) && !devolvidas.has(s(d["id"])));
    if (dev) devolvidas.add(s(dev["id"]));
    return { m, devolvida: !!dev };
  });

  return (
    <div className="space-y-2 px-4 pb-4">
      <div className="flex items-center justify-between"><Label>Materiais utilizados</Label><span className="text-sm font-medium">Custo: {brl(total)}</span></div>
      {linhas.length > 0 && (
        <ul className="divide-y rounded-lg border">{linhas.map(({ m, devolvida }) => { const it = nItem.get(s(m["item_id"])); return (
          <li key={s(m["id"])} className={cn("flex items-center gap-2 p-2 text-sm", devolvida && "text-muted-foreground line-through")}>
            <Package className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="flex-1">{s(it?.["nome"])} · {qtdBr(Number(m["quantidade"]))} {s(it?.["unidade"])}</span>
            <span className="tabular-nums">{brl(Number(m["quantidade"]) * Number(m["custo_unitario"] ?? 0))}</span>
            {editavel && !devolvida && <AcaoIcone titulo="Devolver ao estoque" disabled={salvando} onClick={() => void lancar("devolucao", m)}><ArrowLeftRight className="size-4" /></AcaoIcone>}
          </li>
        ); })}</ul>
      )}
      {editavel && (itens.length && locais.length ? (
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_7rem_auto]">
          <SearchSelect value={v.item_id} onChange={(x) => setV((o) => ({ ...o, item_id: x }))} placeholder="Material" options={alfa(itens.filter((i) => i["ativo"] !== false).map((i) => ({ value: s(i["id"]), label: `${s(i["nome"])} (${s(i["unidade"])})` })))} />
          <SearchSelect value={v.local} onChange={(x) => setV((o) => ({ ...o, local: x }))} placeholder="Retirado de" options={alfa(locais.map((l) => ({ value: s(l["id"]), label: s(l["nome"]) })))} />
          <Input aria-label="Quantidade" inputMode="decimal" placeholder={v.item_id && v.local ? `Disp. ${qtdBr(saldo)}` : "Qtd."} value={v.qtd} onChange={(e) => setV((o) => ({ ...o, qtd: e.target.value }))} />
          <Button type="button" variant="outline" disabled={salvando || falta > 0} onClick={() => void lancar("saida_os")}><Plus className="size-4" /> Usar</Button>
          {falta > 0 && <p role="alert" className="text-xs text-destructive sm:col-span-4">Estoque insuficiente neste local: faltam {qtdBr(falta)}.</p>}
          {v.item_id && <Button type="button" variant={falta > 0 ? "destructive" : "ghost"} size="sm" className="sm:col-span-4 justify-self-start" disabled={salvando} onClick={() => void solicitar()}><ShoppingCart className="size-4" /> Solicitar compra e avisar responsável</Button>}
        </div>
      ) : <p className="text-xs text-muted-foreground">Cadastre itens e locais na aba Estoque & Insumos para lançar materiais.</p>)}
      {!editavel && !linhas.length && <p className="text-xs text-muted-foreground">Nenhum material lançado.</p>}
    </div>
  );
}

/* ------------------------------- Compras & avisos ------------------------------- */

/** Envia o aviso ao responsável configurado; sem configuração (ou com a chave ligada) avisa também a diretoria. */
export async function avisarCompra(condominioId: string, texto: string) {
  const [{ data: cfg }, { data: equipe }] = await Promise.all([
    tabelaLeitura("cond_estoque_config").eq("condominio_id", condominioId).maybeSingle(),
    consultaPorProcedure(db, "cond_equipe", () => db.from("cond_equipe")).select("nome,cargo,celular,fim").eq("condominio_id", condominioId),
  ]);
  const tel = new Set<string>();
  if (cfg?.responsavel_celular) tel.add(String(cfg.responsavel_celular).replace(/\D/g, ""));
  if (!cfg || cfg.avisar_diretoria !== false) destinatariosAviso((equipe ?? []) as Row[], new Date().toLocaleDateString("sv-SE")).forEach((d) => tel.add(d.celular.replace(/\D/g, "")));
  let ok = 0;
  // WhatsApp do condomínio; em branco, o da administradora e depois o da empresa acima.
  const enviar = criarEnvioWhatsappCondominio(condominioId, condominioId);
  for (const t of tel) if (t.length >= 10 && !(await enviar(t, texto))) ok++;
  return ok;
}

function ComprasEstoque({ condominioId, perms, itens }: { condominioId: string; perms: Perms; itens: Row[] }) {
  const qc = useQueryClient();
  const cfgRows = useCondRows("cond_estoque_config", "condominio_id", condominioId).data ?? [];
  const sols = useCondRows("cond_estoque_solicitacoes", "condominio_id", condominioId).data ?? [];
  const cfg = cfgRows[0];
  const [v, setV] = useState<{ nome: string; cel: string; dir: boolean } | null>(null);
  const atual = v ?? { nome: s(cfg?.["responsavel_nome"]), cel: s(cfg?.["responsavel_celular"]), dir: cfg ? cfg["avisar_diretoria"] !== false : true };
  const nItem = new Map(itens.map((i) => [s(i["id"]), i]));
  const inv = () => ["cond_estoque_config", "cond_estoque_solicitacoes"].forEach((t) => qc.invalidateQueries({ queryKey: ["cond", t] }));
  const salvar = async () => {
    const { error } = await db.from("cond_estoque_config").upsert({ condominio_id: condominioId, responsavel_nome: atual.nome || null, responsavel_celular: atual.cel || null, avisar_diretoria: atual.dir, updated_at: new Date().toISOString() });
    if (error) return void toast.error(error.message);
    toast.success("Configuração salva."); setV(null); inv();
  };
  const mudar = async (id: string, status: "comprada" | "cancelada") => {
    if (!(await confirmar({ title: status === "comprada" ? "Marcar como comprada" : "Cancelar solicitação", description: status === "comprada" ? "Lance a entrada por compra em Movimentações para atualizar o saldo." : "A solicitação será cancelada." }))) return;
    const { error } = await db.from("cond_estoque_solicitacoes").update({ status, resolvida_em: new Date().toISOString() }).eq("id", id);
    if (error) return void toast.error(error.message);
    inv();
  };
  const lista = [...sols].sort((a, b) => (a["status"] === "pendente" ? 0 : 1) - (b["status"] === "pendente" ? 0 : 1) || s(b["created_at"]).localeCompare(s(a["created_at"])));
  const cor: Record<string, string> = { pendente: "bg-warning/20 text-warning-foreground", comprada: "bg-success/15 text-success", cancelada: "bg-muted text-muted-foreground" };
  return (
    <div className="space-y-4">
      <fieldset className="space-y-3 rounded-lg border p-4">
        <legend className="flex items-center gap-2 px-1 text-sm font-medium"><Bell className="size-4" aria-hidden /> Quem recebe o aviso de falta / pedido de compra</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="cfg-nome">Responsável (ex.: gestor)</Label><Input id="cfg-nome" value={atual.nome} disabled={!perms.canUpdate} onChange={(e) => setV({ ...atual, nome: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="cfg-cel">Celular (WhatsApp)</Label><Input id="cfg-cel" inputMode="tel" placeholder="(11) 99999-9999" value={atual.cel} disabled={!perms.canUpdate} onChange={(e) => setV({ ...atual, cel: e.target.value })} /></div>
        </div>
        <div className="flex items-center gap-2"><Switch id="cfg-dir" checked={atual.dir} disabled={!perms.canUpdate} onCheckedChange={(x) => setV({ ...atual, dir: x })} /><Label htmlFor="cfg-dir">Avisar também síndico, subsíndico e gerente (Equipe & Diretoria)</Label></div>
        {perms.canUpdate && <div className="flex justify-end"><Button type="button" onClick={() => void salvar()}>Salvar</Button></div>}
      </fieldset>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left"><tr><th className="p-2">Data</th><th className="p-2">Material</th><th className="p-2">Qtd.</th><th className="p-2">Solicitante</th><th className="p-2">Situação</th><th className="p-2 text-right">Ações</th></tr></thead>
          <tbody>
            {!lista.length && <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">Nenhuma solicitação de compra.</td></tr>}
            {lista.map((r) => { const it = nItem.get(s(r["item_id"])); const st = s(r["status"]); return (
              <tr key={s(r["id"])} className="border-t">
                <td className="p-2">{new Date(s(r["created_at"])).toLocaleDateString("pt-BR")}</td>
                <td className="p-2">{s(it?.["nome"]) || "—"}</td>
                <td className="p-2 tabular-nums">{qtdBr(Number(r["quantidade"]))} {s(it?.["unidade"])}</td>
                <td className="p-2">{s(r["solicitante"]) || "—"}</td>
                <td className="p-2"><span className={cn("rounded px-2 py-0.5 text-xs", cor[st])}>{st === "pendente" ? "Pendente" : st === "comprada" ? "Comprada" : "Cancelada"}</span></td>
                <td className="p-2"><div className="flex justify-end gap-1">{perms.canUpdate && st === "pendente" && <>
                  <AcaoIcone titulo="Marcar como comprada" onClick={() => void mudar(s(r["id"]), "comprada")}><Check className="size-4" /></AcaoIcone>
                  <AcaoIcone titulo="Cancelar solicitação" onClick={() => void mudar(s(r["id"]), "cancelada")}><X className="size-4" /></AcaoIcone></>}</div></td>
              </tr>); })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
