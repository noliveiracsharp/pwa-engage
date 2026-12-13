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
import { enviarPrivado, urlAssinada } from "@/lib/arquivos-privados";
import { useAudit } from "@/lib/audit";
import { rowId, text } from "@/lib/crud";
import { formatBRL, formatDate, num, round2 } from "@/lib/orcamentos";
import { comprimirImagem } from "@/lib/image-compress";
import { erroFinanceiro } from "@/lib/financeiro-db";
import { hojeISO } from "@/lib/financeiro";
import { lerComprovante } from "@/lib/reembolsos.functions";
import {
  CATEGORIAS_DESPESA, CATEGORIA_KM, fornecedorPorDocumento, kmPercorrido, parcelasReembolso, proximaDataPagamento, valorDeslocamento,
} from "@/lib/reembolsos";
import type { Row } from "@/lib/row";

type Politica = { dias: number[]; corte: number; valorKm: number; carregando?: boolean; falhou?: boolean };
type Linha = {
  key: number; tipo: "comprovante" | "km"; categoria: string; data: string; estabelecimento: string; cnpj: string;
  valor: string; comprovante: string; parcelas: string; observacao: string; fornecedor_id: string;
  kmModo: "trecho" | "total"; kmIni: string; kmFim: string; kmTotal: string; lendo: boolean;
};

const PARCELAS = Array.from({ length: 24 }, (_, i) => String(i + 1));
const CATS = Object.entries(CATEGORIAS_DESPESA).sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));
const erroColuna = (e: { message?: string } | null) => !!e && /fornecedor_id|parcelas/i.test(e.message ?? "") && /column|schema cache/i.test(e.message ?? "");
const erroCategoria = (e: { message?: string; code?: string } | null) => !!e && (e.code === "23514" || /check constraint/i.test(e.message ?? "")) && /categoria/i.test(e.message ?? "");

/** Prestação de contas: várias despesas (comprovantes e km) num único envio; cada linha vira uma despesa pendente. */
export function LoteDespesasSheet({ cartoes, fornecedores, politica, onClose, onSaved }: {
  cartoes: Row[]; fornecedores: Row[]; politica: Politica; onClose: () => void; onSaved: () => void;
}) {
  const { usuarioId, empresaId } = useAudit();
  const ler = useServerFn(lerComprovante);
  const seq = useRef(1);
  const nova = (categoria: string): Linha => ({
    key: seq.current++, tipo: categoria === CATEGORIA_KM ? "km" : "comprovante", categoria, data: hojeISO(), estabelecimento: "", cnpj: "",
    valor: "", comprovante: "", parcelas: "1", observacao: "", fornecedor_id: "",
    kmModo: "trecho", kmIni: "", kmFim: "", kmTotal: "", lendo: false,
  });
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [motivo, setMotivo] = useState("");
  const [cartao, setCartao] = useState(false);
  const [cartaoId, setCartaoId] = useState("");
  const [salvando, setSalvando] = useState(false);
  const inputs = useRef(new Map<number, HTMLInputElement | null>());
  const ativos = cartoes.filter((c) => c["ativo"] !== false);

  const upd = (key: number, p: Partial<Linha>) => setLinhas((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  /** Km em pt-BR: ponto é milhar (12.400), vírgula é decimal. */
  const nKm = (v: string) => num(v.replace(/\./g, ""));
  const kmDe = (l: Linha) => kmPercorrido(l.kmModo, nKm(l.kmIni), nKm(l.kmFim), nKm(l.kmTotal));
  const valorDe = (l: Linha) => (l.tipo === "km" ? valorDeslocamento(kmDe(l), politica.valorKm) : round2(num(l.valor)));
  const pessoal = (l: Linha) => l.tipo === "km" || !cartao;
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
    if (linhas.some((l) => l.tipo === "km") && kmIndisponivel) return void toast.error("Confira o valor do km nas Configurações antes de salvar.");
    if (!linhas.length) return void toast.error("Adicione pelo menos uma despesa.");
    const semValor = linhas.findIndex((l) => valorDe(l) <= 0);
    if (semValor >= 0) return void toast.error(`Linha ${semValor + 1}: informe o valor${linhas[semValor]?.tipo === "km" ? " (km e R$ por km)" : ""}.`);
    if (cartao && !cartaoId && linhas.some((l) => l.tipo === "comprovante")) return void toast.error("Escolha o cartão corporativo usado.");
    const cab = motivo.trim();
    const regs = linhas.map((l) => {
      const km = kmDe(l);
      const detalheKm = l.tipo === "km"
        ? `Deslocamento: ${km.toLocaleString("pt-BR")} km${l.kmModo === "trecho" ? ` (KM inicial ${l.kmIni}, final ${l.kmFim})` : ""} a ${formatBRL(politica.valorKm)}/km`
        : "";
      const obs = [cab, detalheKm, l.observacao.trim()].filter(Boolean).join(" — ").slice(0, 1000);
      const usaCartao = !pessoal(l);
      return {
        empresa_id: empresaId, usuario_id: usuarioId ?? null, status: "pendente",
        data: l.data, estabelecimento: (l.tipo === "km" ? l.estabelecimento.trim() || "Quilometragem" : l.estabelecimento.trim()) || null,
        cnpj: l.cnpj.replace(/\D/g, "").slice(0, 14) || null, categoria: l.categoria, valor: valorDe(l),
        modalidade: usaCartao ? "cartao" : "reembolso", cartao_id: usaCartao ? cartaoId : null,
        comprovante: l.comprovante || null, observacao: obs || null,
        fornecedor_id: l.fornecedor_id || null, parcelas: usaCartao ? 1 : Math.min(24, Math.max(1, Math.round(num(l.parcelas)))),
      };
    });
    setSalvando(true);
    const gravar = (rs: Record<string, unknown>[]) => supabase.from("despesas_lancamentos").insert(rs as never);
    let lista: Record<string, unknown>[] = regs;
    let { error } = await gravar(lista);
    if (erroCategoria(error)) {
      lista = lista.map((r) => (r["categoria"] === CATEGORIA_KM ? { ...r, categoria: "transporte" } : r));
      ({ error } = await gravar(lista));
      if (!error) toast.warning("Quilometragem salva como Transporte: rode o script atendeai-reembolsos-lote-km.sql.");
    }
    if (erroColuna(error)) {
      if (lista.some((r) => num(r["parcelas"]) > 1)) { setSalvando(false); return void toast.error("Para parcelar, rode o script atendeai-reembolsos-fornecedor-parcelas.sql no SQL Editor."); }
      ({ error } = await gravar(lista.map(({ fornecedor_id: _f, parcelas: _p, ...r }) => r)));
    }
    setSalvando(false);
    if (error) return void toast.error(erroFinanceiro(error));
    toast.success(regs.length > 1 ? `${regs.length} despesas enviadas para aprovação (${formatBRL(total)}).` : "Despesa enviada para aprovação.");
    onSaved(); onClose();
  };

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="flex flex-col gap-0 p-0">
        <SheetHeader className="border-b p-4">
          <SheetTitle>Novo reembolso</SheetTitle>
          <SheetDescription>Escolha a categoria para adicionar cada despesa. Envie os comprovantes ou informe a quilometragem.</SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2"><Label>Motivo / viagem (opcional)</Label>
              <Input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: Visita técnica — Curitiba" /></div>
            <div className="flex items-center gap-3">
              <Switch id="lote-cartao" checked={cartao} onCheckedChange={setCartao} />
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
            const qtd = Math.max(1, Math.round(num(l.parcelas)));
            const parc = pessoal(l) && v > 0 ? parcelasReembolso(v, qtd, previsao) : [];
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
                  <Select value={l.categoria} disabled={l.lendo || salvando} onValueChange={(categoria) => upd(l.key, { categoria, tipo: categoria === CATEGORIA_KM ? "km" : "comprovante" })}>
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
                      <Button type="button" variant="ghost" size="sm" onClick={() => upd(l.key, { comprovante: "" })}><X className="mr-1 h-4 w-4" />Remover anexo</Button>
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
                          <Input inputMode="decimal" value={l.kmIni} onChange={(e) => upd(l.key, { kmIni: e.target.value })} /></div>
                        <div className="space-y-1"><Label className="text-xs">KM final</Label>
                          <Input inputMode="decimal" value={l.kmFim} onChange={(e) => upd(l.key, { kmFim: e.target.value })} /></div>
                      </>
                    ) : (
                      <div className="space-y-1 sm:col-span-2"><Label className="text-xs">KM total</Label>
                        <Input inputMode="decimal" value={l.kmTotal} onChange={(e) => upd(l.key, { kmTotal: e.target.value })} /></div>
                    )}
                    <div className="space-y-1 sm:col-span-2"><Label htmlFor={`valor-km-${l.key}`} className="text-xs">R$ por km</Label>
                      <Input id={`valor-km-${l.key}`} readOnly value={politica.valorKm > 0 ? politica.valorKm.toFixed(2).replace(".", ",") : ""} placeholder={politica.carregando ? "Carregando…" : "Não configurado"} />
                      <p className="text-muted-foreground text-xs">Valor definido nas Configurações; não editável por despesa.</p></div>
                    <p className="bg-muted/50 rounded-md border p-2 text-sm tabular-nums sm:col-span-6">
                      {kmDe(l).toLocaleString("pt-BR")} km × {formatBRL(politica.valorKm)} = <b>{formatBRL(v)}</b>
                      {kmIndisponivel && <span role="status" className="text-muted-foreground block text-xs">{politica.carregando ? "Carregando Configurações…" : politica.falhou ? "Não foi possível carregar as Configurações. Reabra a tela para tentar novamente." : "Defina o valor do km em Configurações antes de salvar."}</span>}
                    </p>
                  </div>
                )}

                {pessoal(l) && (
                  <div className="grid gap-3 sm:grid-cols-6">
                    <div className="space-y-1 sm:col-span-2"><Label className="text-xs">Receber em</Label>
                      <Select value={l.parcelas} onValueChange={(x) => upd(l.key, { parcelas: x })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{PARCELAS.map((k) => <SelectItem key={k} value={k}>{k === "1" ? "À vista (1x)" : `${k}x`}</SelectItem>)}</SelectContent>
                      </Select></div>
                    <p className="text-muted-foreground flex items-start gap-1.5 text-xs sm:col-span-4 sm:pt-6">
                      <CalendarClock className="text-primary mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{parc.length > 1
                        ? <>{formatBRL(v)} em {parc.length}x de {formatBRL(parc[0]?.valor)}. 1ª prevista para <b>{formatDate(parc[0]?.vencimento)}</b>, depois uma por mês.</>
                        : <>Previsão de pagamento: <b>{formatDate(previsao)}</b>, depois da aprovação.</>}</span>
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
          <Select key={linhas.length} value="" disabled={salvando} onValueChange={(categoria) => {
            const linha = nova(categoria);
            setLinhas((ls) => [...ls, linha]);
          }}>
            <SelectTrigger aria-label="Adicionar despesa — escolher categoria" className="w-full justify-start gap-2 [&>svg:last-child]:ml-auto">
              <Plus className="h-4 w-4 shrink-0" /><SelectValue placeholder="Adicionar despesa — categoria" />
            </SelectTrigger>
            <SelectContent searchable className="z-[110]">{CATS.map(([k, t]) => <SelectItem key={k} value={k}>{t}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t p-4">
          <div className="min-w-0">
            <p className="text-muted-foreground text-xs">{linhas.length} {linhas.length === 1 ? "despesa" : "despesas"}</p>
            <p className="truncate text-lg font-bold tabular-nums">{formatBRL(total)}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button variant="outline" onClick={onClose}>Cancelar</Button>
            <Button onClick={salvar} disabled={!linhas.length || salvando || linhas.some((l) => l.lendo || (l.tipo === "km" && kmIndisponivel))}>{salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar</Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
