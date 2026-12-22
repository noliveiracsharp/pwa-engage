import { useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InputMoeda } from "@/components/ui/input-moeda";
import { Label } from "@/components/ui/label";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { confirmar } from "@/components/layout/DialogoGlobal";
import { PagarPara } from "@/components/financeiro/PagarPara";
import { BoletoCampo } from "@/components/financeiro/BoletoCampo";
import { FORMAS_PAGAMENTO } from "@/lib/financeiro";
import { chamarBanco } from "@/lib/banco-api";
import { formatarLinhaDigitavel, lerBoleto } from "@/lib/conta-importacao";
import { rowId, text } from "@/lib/crud";
import { chavePixExibir, rotuloTipoPix, temPix, type DadosBancarios, type TipoPix } from "@/lib/dados-bancarios";
import { saldoTitulo } from "@/lib/financeiro";
import { formatBRL } from "@/lib/orcamentos";
import { ajusteBoleto, erroMotorDesatualizado, erroValorBoleto, erroValorPix, valorMinimoDaRecusa, erroPixEnvio, pixEnvioDe, pixEnvioVivo, podeLiberarPix, statusPagamentoBanco, type MeioPagamentoBanco, type PixEnvio } from "@/lib/pix-envio";
import type { Row } from "@/lib/row";
import { cn } from "@/lib/utils";

const nomeConta = (c: Row) => text(c["descricao"]) || text(c["banco"]) || "Conta";
const dataBR = (iso: string) => iso.split("-").reverse().join("/");

/** Paga um título de Contas a Pagar direto pelo banco integrado — Pix na chave do fornecedor ou boleto pela linha
 *  digitável da conta — e acompanha a situação do pagamento. */
export function PixEnvioDialog({ titulo, nome, dados, contas, envio, meio: meioPedido = "pix", onClose, onChanged, onForma, onManual, bancoDisponivel = true }: {
  titulo: Row; nome: string; dados: DadosBancarios | null; contas: Row[]; envio: PixEnvio | null; meio?: MeioPagamentoBanco; onClose: () => void; onChanged: () => void;
  onForma?: (forma: string) => void; onManual?: () => void;
  bancoDisponivel?: boolean;
}) {
  // Pagamento em andamento aparece sempre; uma recusa anterior só aparece se for do mesmo meio que se quer usar agora.
  const [atual, setAtual] = useState<PixEnvio | null>(envio && (pixEnvioVivo(envio.status) || (envio.status === "falhou" && envio.meio === meioPedido)) ? envio : null);
  const [contaId, setContaId] = useState(() => {
    const doTitulo = text(titulo["conta_bancaria_id"]);
    const c = contas.find((x) => text(rowId(x)) === doTitulo) ?? contas.find((x) => x["padrao"]) ?? contas[0];
    return c ? text(rowId(c)) : "";
  });
  const [ocupado, setOcupado] = useState<"" | "enviar" | "consultar" | "liberar">("");
  // O mesmo pedido vale para toda nova tentativa desta janela: repetir nunca gera um segundo pagamento.
  const pedido = useRef("");
  const trava = useRef(false);
  const saldo = saldoTitulo(titulo);
  const [valorTexto, setValorTexto] = useState(() => String(saldoTitulo(titulo)));
  const [pedidoIniciado, setPedidoIniciado] = useState(false);
  const [linha, setLinha] = useState(() => text(titulo["linha_digitavel"]));
  const conta = contas.find((c) => text(rowId(c)) === contaId);
  const vivo = !!atual && pixEnvioVivo(atual.status);
  const pago = atual?.status === "pago";
  const meio: MeioPagamentoBanco = atual && (vivo || pago) ? atual.meio : meioPedido;
  const boleto = meio === "boleto";
  // Pix: valor até o saldo (parcial). Boleto: o valor que sai da conta quita o saldo; a diferença é juros e multa, ou desconto.
  const valor = Number(valorTexto);
  const erroValor = boleto ? erroValorBoleto(valor) : erroValorPix(valor, saldo);
  const ajuste = boleto && !erroValor ? ajusteBoleto(valor, saldo) : { acrescimo: 0, desconto: 0 };
  const comAjuste = ajuste.acrescimo > 0 || ajuste.desconto > 0;
  const textoAjuste = ajuste.acrescimo > 0 ? `Inclui ${formatBRL(ajuste.acrescimo)} de juros e multa sobre o valor em aberto de ${formatBRL(saldo)}.`
    : ajuste.desconto > 0 ? `Desconto de ${formatBRL(ajuste.desconto)} sobre o valor em aberto de ${formatBRL(saldo)}.` : "";
  const restante = Math.max(0, Math.round((saldo - valor) * 100) / 100);
  const parcial = !boleto && !erroValor && restante > 0;
  const lido = boleto ? lerBoleto(linha) : null;
  const dadosBoleto = lido && "boleto" in lido ? lido.boleto : null;
  const valorDiferente = !!dadosBoleto?.valor && Math.abs(dadosBoleto.valor - saldo) > 0.005;
  const hoje = new Date(); const hojeISO = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-${String(hoje.getDate()).padStart(2, "0")}`;
  const vencido = !!dadosBoleto?.vencimento && dadosBoleto.vencimento < hojeISO;
  // O banco informa o mínimo aceito ao recusar um boleto vencido: oferece usar esse valor, sem trocar sozinho.
  const minimoBanco = boleto && atual?.status === "falhou" ? valorMinimoDaRecusa(atual.erro) : null;
  const sugerirMinimo = minimoBanco !== null && Math.round(valor * 100) < Math.round(minimoBanco * 100);
  const destinoOk = boleto ? !!dadosBoleto : temPix(dados);
  const oQue = boleto ? "boleto" : "Pix";

  const receber = (v: unknown) => {
    const e = pixEnvioDe(v);
    if (!e) return null;
    setAtual(e); onChanged();
    if (e.status === "falhou") { pedido.current = ""; setPedidoIniciado(false); }
    return e;
  };
  const rodar = async (qual: "enviar" | "consultar" | "liberar", fn: () => Promise<void>) => {
    if (trava.current) return;
    trava.current = true; setOcupado(qual);
    try { await fn(); } catch (e) { toast.error(erroPixEnvio(e instanceof Error ? e.message : "", meio)); onChanged(); }
    finally { trava.current = false; setOcupado(""); }
  };
  const avisar = (e: PixEnvio) => {
    const meta = statusPagamentoBanco(e.meio, e.status);
    if (e.status === "pago") toast.success(`${meta.label}. ${e.meio === "pix" && e.valor < saldo ? "O valor foi abatido; o saldo restante continua em aberto." : "O valor foi abatido da conta."}`);
    else if (e.status === "falhou") toast.error(e.erro || `${meta.label}.`);
    else if (e.status === "incerto") toast.error(e.erro || meta.ajuda);
    else toast.success(`${meta.label}.`);
  };

  const enviar = async () => {
    if (!bancoDisponivel || !destinoOk || !conta || saldo <= 0 || erroValor) return;
    const ok = await confirmar(boleto ? {
      title: `Pagar boleto de ${formatBRL(valor)}?`,
      description: `${textoAjuste ? `${textoAjuste} A conta é quitada. ` : ""}Boleto de ${nome || "fornecedor"}, linha digitável terminada em ${dadosBoleto?.linha.slice(-8) ?? ""}. O valor sai da conta ${nomeConta(conta)} e, depois de aceito pelo banco, não pode ser desfeito por aqui.`,
      confirmText: "Pagar boleto",
    } : {
      title: `Enviar Pix de ${formatBRL(valor)}?`,
      description: `Para ${nome || "o fornecedor"}, chave ${dados ? chavePixExibir(dados.pix_tipo, dados.pix_chave) : ""}. ${parcial ? `Pagamento parcial: saldo restante de ${formatBRL(restante)} após a confirmação do banco. ` : ""}O valor sai da conta ${nomeConta(conta)} e, depois de aceito pelo banco, não pode ser desfeito por aqui.`,
      confirmText: "Enviar Pix",
    });
    if (!ok) return;
    await rodar("enviar", async () => {
      // Motor antigo ignoraria o valor informado e enviaria o saldo: confere antes, sem movimentar nada.
      if (parcial || comAjuste) {
        const capacidades = await chamarBanco<{ pix_parcial?: boolean; boleto_valor?: boolean }>("pagamento_capacidades", {});
        if ((parcial ? capacidades.pix_parcial : capacidades.boleto_valor) !== true) throw new Error(erroMotorDesatualizado());
      }
      if (boleto && dadosBoleto && dadosBoleto.linha !== text(titulo["linha_digitavel"]).replace(/\D/g, "")) {
        const { error } = await supabase.from("financeiro_titulos").update({ linha_digitavel: dadosBoleto.linha } as never)
          .eq("id", text(rowId(titulo))).eq("empresa_id", text(titulo["empresa_id"]));
        if (error) throw new Error(`Não foi possível salvar a linha digitável: ${error.message}`);
      }
      if (!pedido.current) pedido.current = crypto.randomUUID();
      setPedidoIniciado(true);
      const r = await chamarBanco<{ envio?: unknown }>(boleto ? "boleto_pagar" : "pix_enviar", { titulo_id: text(rowId(titulo)), conta_id: contaId, pedido_id: pedido.current, ...(!boleto || comAjuste ? { valor } : {}) });
      const e = receber(r.envio);
      if (!e) throw new Error(`O banco não devolveu a situação do ${oQue}. Confira o extrato antes de tentar de novo.`);
      avisar(e);
    });
  };
  const consultar = (silencioso = false) => rodar("consultar", async () => {
    if (!atual) return;
    const r = await chamarBanco<{ envio?: unknown }>("pix_consultar", { envio_id: atual.id });
    const e = receber(r.envio);
    if (e && !silencioso) { if (e.status === "pago" || e.status === "falhou" || e.status === "incerto") avisar(e); else toast.info(`${statusPagamentoBanco(e.meio, e.status).label}.`); }
  });
  const liberar = async () => {
    if (!atual) return;
    const ok = await confirmar({
      title: "Liberar para um novo envio?",
      description: `Faça isto somente depois de conferir no extrato do banco que este ${oQue} não saiu da conta. Se ele tiver saído, um novo envio paga o fornecedor em dobro.`,
      confirmText: "Conferi o extrato, liberar", destructive: true,
    });
    if (!ok) return;
    await rodar("liberar", async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase.rpc as any)("fn_pix_envio_liberar", { p_envio_id: atual.id });
      if (error) throw new Error(error.message);
      receber(data); toast.success("Liberado. Você já pode enviar de novo.");
    });
  };
  // Ao abrir um pagamento em andamento, busca a situação atual no banco uma vez (o boleto sem protocolo é procurado pela linha).
  const podeConsultar = (e: PixEnvio) => e.tem_protocolo || (e.meio === "boleto" && e.status === "incerto");
  const consultou = useRef(false);
  useEffect(() => {
    if (consultou.current || !envio || !pixEnvioVivo(envio.status) || !podeConsultar(envio)) return;
    consultou.current = true; void consultar(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const meta = atual ? statusPagamentoBanco(atual.meio, atual.status) : null;
  return (
    <Dialog open onOpenChange={(o) => !o && !ocupado && onClose()}>
      <DialogContent className="min-w-0 max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{onForma ? "Registrar pagamento" : boleto ? "Pagar boleto pelo banco" : "Pagar com Pix pelo banco"}</DialogTitle>
          <DialogDescription className="break-words">{text(titulo["descricao"])} — {formatBRL(atual && (vivo || pago) ? atual.valor : valor)}</DialogDescription>
        </DialogHeader>

        {atual && meta && (
          <div className="space-y-2 rounded-md border p-3 text-sm" role="status" aria-label={boleto ? "Situação do boleto" : "Situação do Pix"}>
            <span className={cn("inline-block rounded px-2 py-0.5 text-xs font-medium", meta.cls)}>{meta.label}</span>
            <p className="text-muted-foreground">{meta.ajuda}</p>
            {atual.erro && <p className={cn("break-words", pago ? "text-warning" : "text-destructive")}>{atual.erro}</p>}
            {(vivo || pago) && atual.meio === "pix" && atual.pix_chave && (
              <p className="break-all"><span className="text-muted-foreground">Para:</span> {atual.favorecido || nome} • {rotuloTipoPix(atual.pix_tipo)} {chavePixExibir(atual.pix_tipo as TipoPix | "", atual.pix_chave)}</p>
            )}
            {(vivo || pago) && atual.meio === "boleto" && atual.linha_digitavel && (
              <p className="break-all"><span className="text-muted-foreground">Boleto:</span> <span className="font-mono text-xs">{formatarLinhaDigitavel(atual.linha_digitavel)}</span></p>
            )}
          </div>
        )}

        {!vivo && !pago && (
          <>
            {onForma && <div className="space-y-1">
              <Label htmlFor="pagamento-forma">Forma de pagamento</Label>
              <SearchSelect id="pagamento-forma" value={boleto ? "Boleto" : "Pix"} options={FORMAS_PAGAMENTO.map((f) => ({ value: f, label: f }))}
                onChange={onForma} allowClear={false} disabled={!!ocupado || pedidoIniciado} />
            </div>}
            {!boleto && <>
              <PagarPara nome={nome} dados={dados} forma="Pix" />
              <div className="space-y-1">
                <Label htmlFor="pix-valor">Valor do Pix (R$)</Label>
                <InputMoeda id="pix-valor" value={valorTexto} onChange={setValorTexto} disabled={!!ocupado || pedidoIniciado}
                  aria-invalid={!!erroValor} aria-describedby="pix-valor-ajuda" />
                <p id="pix-valor-ajuda" className={cn("text-sm", erroValor ? "text-destructive" : "text-muted-foreground")} aria-live="polite">
                  {erroValor || (parcial ? `Pagamento parcial: saldo restante de ${formatBRL(restante)} após a confirmação do banco.` : `Saldo em aberto: ${formatBRL(saldo)}. Você pode enviar um valor menor.`)}
                </p>
              </div>
            </>}
            {boleto && <BoletoCampo value={linha} onChange={setLinha} disabled={!!ocupado || pedidoIniciado}
              valorConta={saldo} vencimentoConta={text(titulo["vencimento"])} permitirUsar={false} onUsar={() => {}} />}
            {boleto && dadosBoleto && (
              <div className="bg-muted/40 space-y-1 rounded-md border p-3 text-sm" aria-label="Boleto a pagar">
                <p className="text-muted-foreground text-xs font-semibold uppercase tracking-wide">Boleto a pagar</p>
                <p className="font-medium break-words">{nome || "Fornecedor"}</p>
                <p className="font-mono text-xs break-all">{formatarLinhaDigitavel(dadosBoleto.linha)}</p>
                <p className="text-muted-foreground">
                  {dadosBoleto.valor ? `Valor no boleto: ${formatBRL(dadosBoleto.valor)}` : "Este boleto não traz o valor no código."}
                  {dadosBoleto.vencimento ? ` • Vencimento: ${dataBR(dadosBoleto.vencimento)}` : ""}
                </p>
              </div>
            )}
            {boleto && (
              <div className="space-y-1">
                <Label htmlFor="boleto-valor">Valor a pagar (R$)</Label>
                <InputMoeda id="boleto-valor" value={valorTexto} onChange={setValorTexto} disabled={!!ocupado || pedidoIniciado}
                  aria-invalid={!!erroValor} aria-describedby="boleto-valor-ajuda" />
                <p id="boleto-valor-ajuda" className={cn("text-sm", erroValor ? "text-destructive" : "text-muted-foreground")} aria-live="polite">
                  {erroValor || (textoAjuste ? `${textoAjuste} A conta é quitada quando o banco confirmar.`
                    : `Valor em aberto: ${formatBRL(saldo)}. Altere somente se o boleto tiver juros, multa ou desconto.`)}
                </p>
                {sugerirMinimo && minimoBanco !== null && (
                  <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-9" disabled={!!ocupado || pedidoIniciado} onClick={() => setValorTexto(String(minimoBanco))}>
                    Usar o mínimo informado pelo banco: {formatBRL(minimoBanco)}
                  </Button>
                )}
              </div>
            )}
            {boleto && vencido && !comAjuste && !erroValor && dadosBoleto?.vencimento && (
              <p className="bg-warning/15 text-warning rounded-md p-3 text-sm" role="alert">
                Este boleto venceu em {dataBR(dadosBoleto.vencimento)}. O banco só aceita o valor atualizado com juros e multa; pelo valor em aberto, o pagamento tende a ser recusado.
              </p>
            )}
            {boleto && valorDiferente && !comAjuste && dadosBoleto?.valor && (
              <p className="bg-warning/15 text-warning rounded-md p-3 text-sm" role="alert">
                O valor no boleto ({formatBRL(dadosBoleto.valor)}) é diferente do valor em aberto da conta ({formatBRL(saldo)}). Confira o valor a pagar antes de enviar.
              </p>
            )}
            {contas.length === 0 ? (
              <p className="text-muted-foreground bg-muted/40 rounded-md border p-3 text-xs">Nenhuma conta com integração bancária ativa. Ative em Financeiro, Contas bancárias.</p>
            ) : (
              <div className="space-y-1">
                <Label htmlFor="pagamento-conta">Sai da conta</Label>
                <SearchSelect id="pagamento-conta" value={contaId} options={contas.map((c) => ({ value: text(rowId(c)), label: nomeConta(c) }))} placeholder="Escolha a conta" onChange={setContaId} disabled={!!ocupado || pedidoIniciado} />
              </div>
            )}
            {!bancoDisponivel && <p role="alert" className="text-destructive text-sm">Não foi possível confirmar os pagamentos em andamento. Feche e abra novamente antes de enviar.</p>}
            <p className="text-muted-foreground text-xs">
              {boleto
                ? "O boleto é enviado ao banco hoje, pelo valor informado. Se a conta exigir aprovação, ele fica aguardando no aplicativo do banco e a conta só é baixada quando o banco confirmar o pagamento."
                : "O Pix é enviado pelo valor informado. Se a conta exigir aprovação, ele fica aguardando no aplicativo do banco e a conta só é baixada quando o banco confirmar."}
            </p>
          </>
        )}

        <DialogFooter className="min-w-0 gap-2 sm:flex-wrap">
          <Button type="button" variant="outline" disabled={!!ocupado} onClick={onClose}>Fechar</Button>
          {onManual && !vivo && !pago && !pedidoIniciado && <Button type="button" variant="outline" disabled={!!ocupado} onClick={onManual}>Já paguei, registrar baixa</Button>}
          {vivo && atual && podeLiberarPix(atual) && (
            <Button type="button" variant="outline" disabled={!!ocupado} onClick={() => void liberar()}>
              {ocupado === "liberar" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Liberar para novo envio
            </Button>
          )}
          {vivo && atual && podeConsultar(atual) && (
            <Button type="button" disabled={!!ocupado} onClick={() => void consultar()}>
              {ocupado === "consultar" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1 h-4 w-4" />}Atualizar situação
            </Button>
          )}
          {!vivo && !pago && (
            <Button type="button" disabled={!bancoDisponivel || !!ocupado || !destinoOk || !conta || saldo <= 0 || !!erroValor} onClick={() => void enviar()}>
              {ocupado === "enviar" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}
              {ocupado === "enviar" ? "Enviando…" : boleto ? `Pagar boleto de ${formatBRL(valor)}` : `Enviar Pix de ${formatBRL(valor)}`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
