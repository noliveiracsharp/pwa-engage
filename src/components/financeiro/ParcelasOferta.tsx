import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { rowId, text } from "@/lib/crud";
import { SITUACAO_META, hojeISO, situacaoTitulo, titulosDaOferta, type TipoTitulo } from "@/lib/financeiro";
import { aplicarAjusteOferta, erroFinanceiro, itensDaOferta } from "@/lib/financeiro-db";
import { ehParcelaImplantacao, planoAjusteOferta, planoTemAjuste, type ParcelaEsperada } from "@/lib/oferta-titulo-sync";
import { formatBRL, formatDate, num } from "@/lib/orcamentos";
import { lerTabela } from "@/lib/procedures-lista";
import type { Row } from "@/lib/row";
import { cn } from "@/lib/utils";

/**
 * Quadro das parcelas de uma conta gerada por Oferta (mesma leitura do quadro das séries manuais,
 * sem alterar quantidade nem desvincular: isso pertence à Oferta) e o ajuste das parcelas em aberto pela Oferta.
 */
export function ParcelasOferta({ registro, irmas, tipo, readOnly, onAjustado }: { registro: Row; irmas: Row[]; tipo: TipoTitulo; readOnly: boolean; onAjustado: () => void }) {
  const ofertaId = text(registro["origem_id"]);
  const empresaId = text(registro["empresa_id"]);
  const comparar = tipo === "receber" && ehParcelaImplantacao(registro);
  const { data } = useQuery({
    queryKey: ["table", "financeiro_titulos", "ajuste-oferta", ofertaId, empresaId],
    enabled: comparar && !!ofertaId,
    queryFn: async () => {
      const [of, itens, tit] = await Promise.all([
        lerTabela("orcamentos", (q) => q.eq("id", ofertaId)),
        itensDaOferta(ofertaId),
        lerTabela("financeiro_titulos", (q) => q.eq("origem_tipo", "oferta").eq("origem_id", ofertaId).eq("tipo", "receber").eq("empresa_id", empresaId)),
      ]);
      if (of.error) throw of.error;
      if (tit.error) throw tit.error;
      return { oferta: ((of.data ?? []) as Row[])[0] ?? null, itens, titulos: (tit.data ?? []) as Row[] };
    },
  });
  const oferta = data?.oferta ?? null;
  const plano = useMemo(() => {
    if (!data?.oferta) return null;
    // Um título por parcela ou boletos separados de produtos e serviços: as descrições não se confundem.
    const esperadas: ParcelaEsperada[] = [...titulosDaOferta(data.oferta, data.itens), ...titulosDaOferta(data.oferta, data.itens, { separarProdutoServico: true })]
      .filter((t) => t.tipo === "receber" && t.origem_tipo === "oferta");
    return planoAjusteOferta(data.titulos, esperadas, ofertaId);
  }, [data, ofertaId]);

  const ordenadas = useMemo(() => [...irmas].sort((a, b) => text(a["vencimento"]).localeCompare(text(b["vencimento"])) || num(a["parcela_n"]) - num(b["parcela_n"])), [irmas]);
  const soma = ordenadas.reduce((s, t) => s + num(t["valor"]), 0);
  const quitado = ordenadas.filter((t) => t["status"] === "pago").reduce((s, t) => s + num(t["valor_pago"] ?? t["valor"]), 0);
  const numero = text(oferta?.["numero"]).replace(/^#+/, "");

  const [aberto, setAberto] = useState(false);
  const [lancar, setLancar] = useState(true);
  const [venc, setVenc] = useState("");
  const [busy, setBusy] = useState(false);
  const totalComplemento = plano ? plano.complementos.reduce((s, c) => s + c.valor, 0) : 0;
  const temAjuste = !!plano && planoTemAjuste(plano);
  const abrir = () => {
    const hoje = hojeISO();
    setVenc(plano?.ajustes.map((x) => x.vencimento).filter((d) => d >= hoje).sort()[0] ?? hoje);
    setLancar(true); setAberto(true);
  };
  const nadaAFazer = !plano || (plano.ajustes.length === 0 && !(lancar && plano.complementos.length > 0));
  const aplicar = async () => {
    if (!plano || !oferta) return;
    if (lancar && plano.complementos.length && !/^\d{4}-\d{2}-\d{2}$/.test(venc)) return void toast.error("Informe o vencimento do complemento.");
    setBusy(true);
    try {
      const r = await aplicarAjusteOferta({ empresaId, ofertaId, numero: text(oferta["numero"]), itens: data?.itens ?? [],
        clienteId: (oferta["parceiro_id"] ?? oferta["parceiros_id"] ?? null) as string | null, plano, complemento: { lancar, vencimento: venc } });
      toast.success([`${r.ajustadas} parcela(s) ajustada(s) pela Oferta`, r.complementos ? "complemento lançado" : ""].filter(Boolean).join(" e ") + ".");
      setAberto(false); onAjustado();
    } catch (e) { toast.error(erroFinanceiro(e)); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm sm:col-span-2" data-testid="parcelas-oferta">
      <p>Esta conta faz parte das {ordenadas.length} parcelas geradas pela Oferta{numero ? ` #${numero}` : ""}. Ao salvar, você escolhe se as alterações valem também para as demais parcelas. A quantidade de parcelas é definida na Oferta.</p>
      {temAjuste && plano && (
        <div role="alert" className="border-warning bg-warning/10 space-y-2 rounded-md border p-3">
          <p className="flex items-start gap-2 font-medium"><AlertTriangle className="text-warning mt-0.5 h-4 w-4 shrink-0" />
            <span>Estas parcelas não batem com a Oferta{plano.ajustes.length ? `: ${plano.ajustes.length} em aberto com valor diferente` : ""}{totalComplemento > 0 ? `${plano.ajustes.length ? " e " : ": "}${formatBRL(totalComplemento)} a receber de parcela já recebida` : ""}.</span></p>
          {!readOnly && <Button type="button" size="sm" onClick={abrir}>Ajustar pela Oferta</Button>}
        </div>
      )}
      <div className="rounded-md border border-primary/20 bg-background">
        <div className="text-muted-foreground grid grid-cols-[2.75rem_minmax(0,1fr)_auto_auto] gap-x-2 px-3 pt-2 text-xs font-medium sm:grid-cols-4">
          <span>Parcela</span><span>Vencimento</span><span className="text-right">Valor</span><span className="min-w-[4.5rem] text-right">Situação</span>
        </div>
        <div className="max-h-56 overflow-y-auto px-3" role="region" aria-label="Parcelas da Oferta" tabIndex={0}>
          {ordenadas.map((t, i) => {
            const s = situacaoTitulo(t, hojeISO());
            const atual = text(rowId(t)) === text(rowId(registro));
            return (
              <div key={text(rowId(t))} className={cn("grid grid-cols-[2.75rem_minmax(0,1fr)_auto_auto] items-center gap-x-2 py-0.5 text-xs tabular-nums sm:grid-cols-4 sm:text-sm", atual && "font-semibold text-primary")} aria-current={atual ? "true" : undefined}>
                <span>{i + 1}/{ordenadas.length}{atual && <span className="hidden sm:inline"> • esta</span>}</span><span>{formatDate(t["vencimento"])}</span>
                <span className="text-right">{formatBRL(t["valor"])}</span>
                <span className="min-w-[4.5rem] text-right"><span className={cn("rounded px-1.5 py-0.5 text-[10px] font-medium", SITUACAO_META[s].badge)}>{SITUACAO_META[s].label(tipo)}</span></span>
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap justify-between gap-x-4 border-t border-primary/20 px-3 py-2 text-xs font-semibold">
          <span>Total {formatBRL(soma)}</span><span>Quitado {formatBRL(quitado)}</span>
        </div>
      </div>

      {aberto && plano && (
        <Dialog open onOpenChange={(o) => !o && !busy && setAberto(false)}>
          <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Ajustar parcelas pela Oferta{numero ? ` #${numero}` : ""}</DialogTitle>
              <DialogDescription>Só parcelas em aberto mudam de valor, e os itens delas são refeitos pelo preço da Oferta. Parcelas já recebidas e notas fiscais emitidas não são alteradas.</DialogDescription>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              {plano.ajustes.length > 0 && (
                <div className="rounded-md border">
                  <div className="text-muted-foreground grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-3 px-3 pt-2 text-xs font-medium"><span>Vencimento</span><span className="text-right">De</span><span className="text-right">Para</span></div>
                  <div className="max-h-48 overflow-y-auto px-3 pb-1" role="region" aria-label="Parcelas que mudam" tabIndex={0}>
                    {plano.ajustes.map((x) => (
                      <div key={x.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-3 py-0.5 tabular-nums">
                        <span>{formatDate(x.vencimento)}</span><span className="text-muted-foreground text-right line-through">{formatBRL(x.de)}</span><span className="text-right font-semibold">{formatBRL(x.para)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {plano.ajustes.some((x) => x.cobrancaEnviada) && (
                <p className="border-warning bg-warning/10 rounded-md border p-2">{plano.ajustes.filter((x) => x.cobrancaEnviada).length} parcela(s) já tiveram a cobrança enviada ao cliente: gere e envie um novo boleto com o valor atualizado.</p>
              )}
              {plano.complementos.length > 0 && (
                <div className="space-y-2 rounded-md border p-3">
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor="ajuste-complemento">Lançar {formatBRL(totalComplemento)} que faltaram nas parcelas já recebidas em uma conta complementar</Label>
                    <Switch id="ajuste-complemento" checked={lancar} onCheckedChange={setLancar} />
                  </div>
                  {lancar && (
                    <div className="space-y-1"><Label htmlFor="ajuste-venc">Vencimento do complemento</Label>
                      <Input id="ajuste-venc" type="date" className="w-44" value={venc} onChange={(e) => setVenc(e.target.value)} /></div>
                  )}
                  <p className="text-muted-foreground text-xs">O complemento nasce em aberto, sem nova nota fiscal, e a parcela recebida continua como foi baixada.</p>
                </div>
              )}
              {plano.recebidoAMais > 0 && <p className="text-muted-foreground">Parcelas já recebidas somam {formatBRL(plano.recebidoAMais)} acima da Oferta. Nada é lançado por isso.</p>}
              {plano.semPar > 0 && <p className="text-muted-foreground">{plano.semPar} parcela(s) não existem mais no parcelamento da Oferta e ficam como estão.</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setAberto(false)}>Cancelar</Button>
              <Button type="button" disabled={busy || nadaAFazer} onClick={() => void aplicar()}>{busy ? "Ajustando…" : "Confirmar ajuste"}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
