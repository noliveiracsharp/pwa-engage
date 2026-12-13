import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { CalendarClock, Car, Loader2, Plus, Receipt, ScanText, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { UploadInfo } from "@/components/ui/upload-info";
import { supabase } from "@/integrations/supabase/client";
import { abrirArquivo, enviarPrivado, urlAssinada } from "@/lib/arquivos-privados";
import { useAudit } from "@/lib/audit";
import { rowId, text } from "@/lib/crud";
import { formatBRL, formatDate, num, round2 } from "@/lib/orcamentos";
import { comprimirImagem } from "@/lib/image-compress";
import { erroFinanceiro } from "@/lib/financeiro-db";
import { hojeISO } from "@/lib/financeiro";
import { lerComprovante } from "@/lib/reembolsos.functions";
import {
  CATEGORIAS_DESPESA, CATEGORIA_KM, itensReembolso, fornecedorPorDocumento, kmPercorrido, parcelasReembolso, proximaDataPagamento, valorDeslocamento,
} from "@/lib/reembolsos";
import type { Row } from "@/lib/row";

type Politica = { dias: number[]; corte: number; valorKm: number; carregando?: boolean; falhou?: boolean };
type Linha = {
  original?: Row; key: number; tipo: "comprovante" | "km"; categoria: string; data: string; estabelecimento: string; cnpj: string;
  valor: string; comprovante: string; observacao: string; fornecedor_id: string;
  legacyKm: boolean; kmModo: "trecho" | "total"; kmIni: string; kmFim: string; kmTotal: string; lendo: boolean;
};

const PARCELAS = Array.from({ length: 24 }, (_, i) => String(i + 1));
const CATS = Object.entries(CATEGORIAS_DESPESA).sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));

/** Uma prestação de contas com cabeçalho e itens preservados num único registro. */
export function LoteDespesasSheet({ cartoes, fornecedores, politica, registro = null, readOnly = false, onClose, onSaved }: {
  cartoes: Row[]; fornecedores: Row[]; politica: Politica; registro?: Row | null; readOnly?: boolean; onClose: () => void; onSaved: () => void;
}) {
  const { usuarioId, empresaId } = useAudit();
  const ler = useServerFn(lerComprovante);
  const seq = useRef(1);
  const nova = (categoria: string): Linha => ({
    key: seq.current++, tipo: categoria === CATEGORIA_KM ? "km" : "comprovante", categoria, data: hojeISO(), estabelecimento: "", cnpj: "",
    valor: "", comprovante: "", observacao: "", fornecedor_id: "",
    legacyKm: false, kmModo: "trecho", kmIni: "", kmFim: "", kmTotal: "", lendo: false,
  });
  const [linhas, setLinhas] = useState<Linha[]>(() => itensReembolso(registro).map((r) => ({
    ...nova(text(r["categoria"])), original: r, data: text(r["data"]), estabelecimento: text(r["estabelecimento"]),
    cnpj: text(r["cnpj"]), valor: String(num(r["valor"])).replace(".", ","), comprovante: text(r["comprovante"]),
    observacao: text(r["observacao"]), fornecedor_id: text(r["fornecedor_id"]),
    legacyKm: text(r["categoria"]) === CATEGORIA_KM && !r["kmModo"], kmModo: r["kmModo"] === "total" ? "total" : "trecho", kmIni: text(r["kmIni"]), kmFim: text(r["kmFim"]), kmTotal: text(r["kmTotal"]),
  })));
  const idEnvio = useRef<string | null>(registro ? text(rowId(registro)) : null);
  const [parcelas, setParcelas] = useState(String(Math.max(1, num(registro?.["parcelas"]) || 1)));
  const [motivo, setMotivo] = useState(text(registro?.["estabelecimento"]));
  const [cartao, setCartao] = useState(() => itensReembolso(registro).some((i) => i["modalidade"] === "cartao"));
  const [mudouCartao, setMudouCartao] = useState(false);
  const [cartaoId, setCartaoId] = useState(() => text(itensReembolso(registro).find((i) => i["cartao_id"])?.["cartao_id"]));
  const [salvando, setSalvando] = useState(false);
  const inputs = useRef(new Map<number, HTMLInputElement | null>());
  const ativos = cartoes.filter((c) => c["ativo"] !== false);

  const upd = (key: number, p: Partial<Linha>) => setLinhas((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  /** Km em pt-BR: ponto é milhar (12.400), vírgula é decimal. */
  const nKm = (v: string) => num(v.replace(/\./g, ""));
  const kmDe = (l: Linha) => kmPercorrido(l.kmModo, nKm(l.kmIni), nKm(l.kmFim), nKm(l.kmTotal));
  const valorDe = (l: Linha) => (l.tipo === "km" ? (readOnly || l.legacyKm ? round2(num(l.valor)) : valorDeslocamento(kmDe(l), politica.valorKm)) : round2(num(l.valor)));
  const pessoal = (l: Linha) => l.tipo === "km" || (l.original && !mudouCartao ? l.original["modalidade"] !== "cartao" : !cartao);
  const totalPessoal = round2(linhas.filter(pessoal).reduce((s, l) => s + valorDe(l), 0));
  const total = round2(linhas.reduce((s, l) => s + valorDe(l), 0));
  const previsao = proximaDataPagamento(hojeISO(), politica.dias, politica.corte);

  const enviar = async (key: number, recebido: File) => {
    const quilometragem = linhas.find((l) => l.key === key)?.tipo === "km";
    upd(key, { lendo: true });
    try {
      let original = recebido;
      if (/image\/hei[cf]/i.test(recebido.type) || /\.hei[cf]$/i.test(recebido.name)) {
        const heic2any = (await import("heic2any")).default;
        const out = await heic2any({ blob: recebido, toType: "image/jpeg", quality: 0.9 });
        const blob = (Array.isArray(out) ? out[0] : out) ?? recebido;
        original = new File([blob], recebido.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
      }
      const pdf = original.type === "application/pdf";
      const file = pdf ? original : await comprimirImagem(original, "laudo");
      const ref = await enviarPrivado(file, "reembolsos");
      upd(key, { comprovante: ref });
      if (quilometragem) { toast.success("Comprovante de quilometragem anexado."); return; }
      const url = await urlAssinada(ref);
      const { data: s } = await supabase.auth.getSession();
      const r = await ler({ data: { url, pdf, token: s.session?.access_token } });
      if (r.erro) return void toast.warning(r.erro);
      setLinhas((ls) => ls.map((l) => l.key !== key ? l : {
        ...l,
        valor: r.valor ? String(r.valor).replace(".", ",") : l.valor,
        data: r.data ?? l.data,
        estabelecimento: r.estabelecimento ?? l.estabelecimento,
        cnpj: r.cnpj ?? l.cnpj,
        categoria: r.categoria && CATEGORIAS_DESPESA[r.categoria] && r.categoria !== CATEGORIA_KM ? r.categoria : l.categoria,
        fornecedor_id: l.fornecedor_id || fornecedorPorDocumento(fornecedores, r.cnpj),
      }));
      toast.success("Comprovante lido. Confira a linha.");
    } catch (e) {
      toast.error(erroFinanceiro(e));
    } finally { upd(key, { lendo: false }); }
  };

  const kmIndisponivel = politica.carregando || politica.falhou || politica.valorKm <= 0;
  const salvar = async () => {
    if (linhas.some((l) => l.tipo === "km" && !l.legacyKm) && kmIndisponivel) return void toast.error("Confira o valor do km nas Configurações antes de salvar.");
    if (!linhas.length) return void toast.error("Adicione pelo menos uma despesa.");
    const semValor = linhas.findIndex((l) => valorDe(l) <= 0);
    if (semValor >= 0) return void toast.error(`Linha ${semValor + 1}: informe o valor${linhas[semValor]?.tipo === "km" ? " (km e R$ por km)" : ""}.`);
    if (!cartaoId && linhas.some((l) => !pessoal(l) && !(l.original && !mudouCartao && l.original["cartao_id"]))) return void toast.error("Escolha o cartão corporativo usado.");
    const cab = motivo.trim() || "Prestação de contas";
    const regs = linhas.map((l) => {
      const km = kmDe(l);
      const detalheKm = l.tipo === "km" && !l.legacyKm
        ? `Deslocamento: ${km.toLocaleString("pt-BR")} km${l.kmModo === "trecho" ? ` (KM inicial ${l.kmIni}, final ${l.kmFim})` : ""} a ${formatBRL(politica.valorKm)}/km`
        : "";
      const obs = [detalheKm && !l.observacao.includes("Deslocamento:") ? detalheKm : "", l.observacao.trim()].filter(Boolean).join(" — ").slice(0, 1000);
      const usaCartao = !pessoal(l);
      return {
        ...l.original,
        data: l.data, estabelecimento: (l.tipo === "km" ? l.estabelecimento.trim() || "Quilometragem" : l.estabelecimento.trim()) || null,
        cnpj: l.cnpj.replace(/\D/g, "").slice(0, 14) || null, categoria: l.categoria, valor: valorDe(l),
        modalidade: usaCartao ? "cartao" : "reembolso", cartao_id: usaCartao ? (l.original && !mudouCartao ? l.original["cartao_id"] : cartaoId) : null,
        comprovante: l.comprovante || null, observacao: obs || null,
        fornecedor_id: l.fornecedor_id || null, kmModo: l.legacyKm ? null : l.kmModo, kmIni: l.kmIni, kmFim: l.kmFim, kmTotal: l.kmTotal, valor_km: l.tipo === "km" && !l.legacyKm ? politica.valorKm : null,
      };
    });
    setSalvando(true);
    const dados = {
      estabelecimento: cab, data: registro?.["data"] || regs[0]?.data || hojeISO(),
      valor: total, categoria: "outros", modalidade: totalPessoal > 0 ? "reembolso" : "cartao",
      cartao_id: cartaoId || null, parcelas: totalPessoal > 0 ? Math.min(24, Math.max(1, Math.round(num(parcelas)))) : 1,
      itens: regs, observacao: registro?.["observacao"] || null,
    };
    idEnvio.current ??= crypto.randomUUID();
    const { error } = registro
      ? await supabase.from("despesas_lancamentos").update(dados as never).eq("id", idEnvio.current).eq("status", "pendente").select("id").single()
      : await supabase.from("despesas_lancamentos").insert({ ...dados, id: idEnvio.current, empresa_id: empresaId, usuario_id: usuarioId ?? null, status: "pendente" } as never);
    setSalvando(false);
    if (error) return void toast.error(/itens|schema cache|column/i.test(error.message) ? "Instale o script atendeai-reembolsos-consolidado.sql antes de salvar. Nenhum item foi enviado separadamente." : erroFinanceiro(error));
    toast.success("Reembolso único enviado para aprovação.");
    onSaved(); onClose();
  };

  return (
    <Sheet open onOpenChange={(o) => !o && !salvando && onClose()}>
      <SheetContent side="right" className="flex flex-col gap-0 p-0">
        <SheetHeader className="border-b p-4">
          <SheetTitle>{registro ? "Reembolso" : "Novo reembolso"}</SheetTitle>
          <SheetDescription>Escolha a categoria para adicionar cada despesa. Envie os comprovantes ou informe a quilometragem.</SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto p-4"><fieldset disabled={readOnly || salvando} className="min-w-0 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2"><Label>Motivo / viagem</Label>
              <Input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: Visita técnica — Curitiba" /></div>
            <div className="flex items-center gap-3">
              <Switch id="lote-cartao" checked={cartao} onCheckedChange={(v) => { setCartao(v); setMudouCartao(true); }} />
              <Label htmlFor="lote-cartao">Comprovantes pagos com cartão corporativo</Label>
            </div>
            {cartao && (
              <Select value={cartaoId} onValueChange={setCartaoId}>
                <SelectTrigger><SelectValue placeholder="Escolha o cartão" /></SelectTrigger>
                <SelectContent>{ativos.map((c) => <SelectItem key={text(rowId(c))} value={text(rowId(c))}>{text(c["descricao"])}{c["final4"] ? ` • final ${text(c["final4"])}` : ""}</SelectItem>)}</SelectContent>
              </Select>
            )}
          </div>

          {linhas.map((l, i) => {
            const v = valorDe(l);
            return (
              <div key={l.key} className="bg-card space-y-3 rounded-lg border p-3">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                  <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
                    {l.tipo === "km" ? <Car className="text-primary h-4 w-4 shrink-0" /> : <Receipt className="text-primary h-4 w-4 shrink-0" />}
                    <span className="truncate">{i + 1}. {l.tipo === "km" ? "Quilometragem" : CATEGORIAS_DESPESA[l.categoria] ?? "Despesa"}</span>
                  </p>
                  <Button type="button" variant="ghost" size="icon" title="Remover linha" aria-label="Remover linha" className="shrink-0"
                    onClick={() => setLinhas((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 className="text-destructive h-4 w-4" /></Button>
                </div>

                <div className="space-y-1">
                  <Label htmlFor={`categoria-${l.key}`} className="text-xs">Categoria</Label>
                  <Select value={l.categoria} disabled={l.lendo || salvando} onValueChange={(categoria) => upd(l.key, { categoria, legacyKm: categoria === CATEGORIA_KM && l.legacyKm, tipo: categoria === CATEGORIA_KM ? "km" : "comprovante" })}>
                    <SelectTrigger id={`categoria-${l.key}`}><SelectValue /></SelectTrigger>
                    <SelectContent searchable className="z-[110]">{CATS.map(([k, t]) => <SelectItem key={k} value={k}>{t}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-1"><Label className="text-xs">Comprovante</Label><UploadInfo perfil="laudo" arquivos /></div>
                  <input ref={(el) => { inputs.current.set(l.key, el); }} type="file" accept="image/*,application/pdf" capture="environment" className="hidden"
                    onChange={(e) => { const fl = e.target.files?.[0]; e.target.value = ""; if (fl) void enviar(l.key, fl); }} />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="outline" size="sm" disabled={l.lendo} onClick={() => inputs.current.get(l.key)?.click()}>
                      {l.lendo ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ScanText className="mr-2 h-4 w-4" />}
                      {l.lendo ? "Enviando…" : l.comprovante ? "Trocar comprovante" : "Fotografar / enviar"}
                    </Button>
                    {l.comprovante && !l.lendo && (
                      <><Button type="button" variant="outline" size="sm" onClick={() => abrirArquivo(l.comprovante).catch((e) => toast.error(erroFinanceiro(e)))}>Ver anexo</Button><Button type="button" variant="ghost" size="sm" onClick={() => upd(l.key, { comprovante: "" })}><X className="mr-1 h-4 w-4" />Remover anexo</Button></>
                    )}
                  </div>
                </div>

                {l.tipo === "comprovante" ? (
                  <div className="grid gap-3 sm:grid-cols-6">
                    <div className="space-y-1 sm:col-span-2"><Label className="text-xs">Data</Label>
                      <Input type="date" value={l.data} onChange={(e) => upd(l.key, { data: e.target.value })} /></div>
                    <div className="space-y-1 sm:col-span-2"><Label className="text-xs">Valor (R$) *</Label>
                      <Input inputMode="decimal" value={l.valor} placeholder="0,00" onChange={(e) => upd(l.key, { valor: e.target.value })} /></div>
                    <div className="space-y-1 sm:col-span-4"><Label className="text-xs">Estabelecimento</Label>
                      <Input value={l.estabelecimento} onChange={(e) => upd(l.key, { estabelecimento: e.target.value })} /></div>
                    <div className="space-y-1 sm:col-span-2"><Label className="text-xs">CNPJ</Label>
                      <Input value={l.cnpj} inputMode="numeric" onChange={(e) => upd(l.key, { cnpj: e.target.value, fornecedor_id: l.fornecedor_id || fornecedorPorDocumento(fornecedores, e.target.value) })} /></div>
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-6">
                    <div className="space-y-1 sm:col-span-2"><Label className="text-xs">Data</Label>
                      <Input type="date" value={l.data} onChange={(e) => upd(l.key, { data: e.target.value })} /></div>
                    <div className="space-y-1 sm:col-span-4"><Label className="text-xs">Trajeto (opcional)</Label>
                      <Input value={l.estabelecimento} placeholder="Ex.: Escritório → Cliente" onChange={(e) => upd(l.key, { estabelecimento: e.target.value })} /></div>
                    <div className="space-y-1 sm:col-span-2"><Label className="text-xs">Informar</Label>
                      <Select value={l.kmModo} onValueChange={(x) => upd(l.key, { kmModo: x === "total" ? "total" : "trecho" })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="trecho">KM inicial e final</SelectItem>
                          <SelectItem value="total">KM total</SelectItem>
                        </SelectContent>
                      </Select></div>
                    {l.kmModo === "trecho" ? (
                      <>
                        <div className="space-y-1"><Label className="text-xs">KM inicial</Label>
                          <Input inputMode="decimal" value={l.kmIni} onChange={(e) => upd(l.key, { kmIni: e.target.value, legacyKm: false })} /></div>
                        <div className="space-y-1"><Label className="text-xs">KM final</Label>
                          <Input inputMode="decimal" value={l.kmFim} onChange={(e) => upd(l.key, { kmFim: e.target.value, legacyKm: false })} /></div>
                      </>
                    ) : (
                      <div className="space-y-1 sm:col-span-2"><Label className="text-xs">KM total</Label>
                        <Input inputMode="decimal" value={l.kmTotal} onChange={(e) => upd(l.key, { kmTotal: e.target.value, legacyKm: false })} /></div>
                    )}
                    <div className="space-y-1 sm:col-span-2"><Label htmlFor={`valor-km-${l.key}`} className="text-xs">R$ por km</Label>
                      <Input id={`valor-km-${l.key}`} readOnly value={(readOnly ? num(itensReembolso(registro)[i]?.["valor_km"]) : politica.valorKm) > 0 ? (readOnly ? num(itensReembolso(registro)[i]?.["valor_km"]) : politica.valorKm).toFixed(2).replace(".", ",") : ""} placeholder={politica.carregando ? "Carregando…" : "Não configurado"} />
                      <p className="text-muted-foreground text-xs">Valor definido nas Configurações; não editável por despesa.</p></div>
                    <p className="bg-muted/50 rounded-md border p-2 text-sm tabular-nums sm:col-span-6">
                      {l.legacyKm ? <>Valor da quilometragem já lançada: <b>{formatBRL(v)}</b>. Preencha os KM para recalcular; a observação original foi preservada.</> : <>{kmDe(l).toLocaleString("pt-BR")} km × {formatBRL(readOnly ? itensReembolso(registro)[i]?.["valor_km"] : politica.valorKm)} = <b>{formatBRL(v)}</b></>}
                      {!readOnly && !l.legacyKm && kmIndisponivel && <span role="status" className="text-muted-foreground block text-xs">{politica.carregando ? "Carregando Configurações…" : politica.falhou ? "Não foi possível carregar as Configurações. Reabra a tela para tentar novamente." : "Defina o valor do km em Configurações antes de salvar."}</span>}
                    </p>
                  </div>
                )}

                <Input value={l.observacao} placeholder="Observação (cliente, projeto, OS, veículo…)" onChange={(e) => upd(l.key, { observacao: e.target.value })} />
              </div>
            );
          })}

          {!linhas.length && (
            <p className="text-muted-foreground rounded-lg border border-dashed p-4 text-center text-sm">
              Nenhuma despesa adicionada. Escolha uma categoria abaixo para começar.
            </p>
          )}
          {!readOnly && <Select key={linhas.length} value="" disabled={salvando} onValueChange={(categoria) => {
            const linha = nova(categoria);
            setLinhas((ls) => [...ls, linha]);
          }}>
            <SelectTrigger aria-label="Adicionar despesa — escolher categoria" className="w-full justify-start gap-2 [&>svg:last-child]:ml-auto">
              <Plus className="h-4 w-4 shrink-0" /><SelectValue placeholder="Adicionar despesa — categoria" />
            </SelectTrigger>
            <SelectContent searchable className="z-[110]">{CATS.map(([k, t]) => <SelectItem key={k} value={k}>{t}</SelectItem>)}</SelectContent>
          </Select>}
          {totalPessoal > 0 && <div className="space-y-2 rounded-lg border p-3">
            <Label htmlFor="reembolso-parcelas">Receber o reembolso em</Label>
            <Select value={parcelas} onValueChange={setParcelas}>
              <SelectTrigger id="reembolso-parcelas"><SelectValue /></SelectTrigger>
              <SelectContent searchable>{PARCELAS.map((k) => <SelectItem key={k} value={k}>{k === "1" ? "À vista (1x)" : `${k}x`}</SelectItem>)}</SelectContent>
            </Select>
            <p className="text-muted-foreground text-xs">Parcelamento único para a prestação de contas. Em 1x, gera uma conta a pagar com o total a reembolsar de {formatBRL(totalPessoal)}.</p>
            {!readOnly && <p className="text-muted-foreground flex gap-2 text-xs"><CalendarClock className="h-4 w-4 shrink-0" />Primeiro pagamento previsto para {formatDate(previsao)}, após aprovação.</p>}
            {!readOnly && num(parcelas) > 1 && <ul className="text-muted-foreground space-y-1 text-xs">{parcelasReembolso(totalPessoal, num(parcelas), previsao).map((p) => <li key={p.n}>{p.n}/{p.total} — {formatDate(p.vencimento)} — {formatBRL(p.valor)}</li>)}</ul>}
          </div>}
          {cartao && <p className="text-muted-foreground text-xs">Cartão corporativo: {formatBRL(round2(total - totalPessoal))}. Este valor não gera reembolso ao colaborador.</p>}
        </fieldset>
        {readOnly && linhas.some((l) => l.comprovante) && <div className="mt-4 space-y-2">{linhas.filter((l) => l.comprovante).map((l) => <Button key={l.key} className="w-full" variant="outline" onClick={() => abrirArquivo(l.comprovante).catch((e) => toast.error(erroFinanceiro(e)))}>Ver comprovante — {CATEGORIAS_DESPESA[l.categoria]}</Button>)}</div>}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t p-4">
          <div className="min-w-0">
            <p className="text-muted-foreground text-xs">{linhas.length} {linhas.length === 1 ? "despesa" : "despesas"}</p>
            <p className="truncate text-lg font-bold tabular-nums">{formatBRL(total)}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button variant="outline" disabled={salvando} onClick={onClose}>{readOnly ? "Fechar" : "Cancelar"}</Button>
            {!readOnly && <Button onClick={salvar} disabled={!linhas.length || salvando || linhas.some((l) => l.lendo || (l.tipo === "km" && !l.legacyKm && kmIndisponivel))}>{salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar</Button>}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
