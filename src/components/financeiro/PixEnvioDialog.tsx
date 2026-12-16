import { useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { confirmar } from "@/components/layout/DialogoGlobal";
import { PagarPara } from "@/components/financeiro/PagarPara";
import { chamarBanco } from "@/lib/banco-api";
import { rowId, text } from "@/lib/crud";
import { chavePixExibir, rotuloTipoPix, temPix, type DadosBancarios, type TipoPix } from "@/lib/dados-bancarios";
import { saldoTitulo } from "@/lib/financeiro";
import { formatBRL } from "@/lib/orcamentos";
import { STATUS_PIX_ENVIO, erroPixEnvio, pixEnvioDe, pixEnvioVivo, podeLiberarPix, type PixEnvio } from "@/lib/pix-envio";
import type { Row } from "@/lib/row";
import { cn } from "@/lib/utils";

const nomeConta = (c: Row) => text(c["descricao"]) || text(c["banco"]) || "Conta";

/** Paga um título de Contas a Pagar por Pix, direto pelo banco integrado, e acompanha a situação do envio. */
export function PixEnvioDialog({ titulo, nome, dados, contas, envio, onClose, onChanged }: {
  titulo: Row; nome: string; dados: DadosBancarios | null; contas: Row[]; envio: PixEnvio | null; onClose: () => void; onChanged: () => void;
}) {
  const [atual, setAtual] = useState<PixEnvio | null>(envio && (pixEnvioVivo(envio.status) || envio.status === "falhou") ? envio : null);
  const [contaId, setContaId] = useState(() => {
    const doTitulo = text(titulo["conta_bancaria_id"]);
    const c = contas.find((x) => text(rowId(x)) === doTitulo) ?? contas.find((x) => x["padrao"]) ?? contas[0];
    return c ? text(rowId(c)) : "";
  });
  const [ocupado, setOcupado] = useState<"" | "enviar" | "consultar" | "liberar">("");
  // O mesmo pedido vale para toda nova tentativa desta janela: repetir nunca gera um segundo Pix.
  const pedido = useRef("");
  const trava = useRef(false);
  const saldo = saldoTitulo(titulo);
  const conta = contas.find((c) => text(rowId(c)) === contaId);
  const vivo = !!atual && pixEnvioVivo(atual.status);
  const pago = atual?.status === "pago";

  const receber = (v: unknown) => {
    const e = pixEnvioDe(v);
    if (!e) return null;
    setAtual(e); onChanged();
    if (e.status === "falhou") pedido.current = "";
    return e;
  };
  const rodar = async (qual: "enviar" | "consultar" | "liberar", fn: () => Promise<void>) => {
    if (trava.current) return;
    trava.current = true; setOcupado(qual);
    try { await fn(); } catch (e) { toast.error(erroPixEnvio(e instanceof Error ? e.message : "")); onChanged(); }
    finally { trava.current = false; setOcupado(""); }
  };

  const enviar = async () => {
    if (!temPix(dados) || !conta || saldo <= 0) return;
    const ok = await confirmar({
      title: `Enviar Pix de ${formatBRL(saldo)}?`,
      description: `Para ${nome || "o fornecedor"}, chave ${chavePixExibir(dados.pix_tipo, dados.pix_chave)}. O valor sai da conta ${nomeConta(conta)} e, depois de aceito pelo banco, não pode ser desfeito por aqui.`,
      confirmText: "Enviar Pix",
    });
    if (!ok) return;
    if (!pedido.current) pedido.current = crypto.randomUUID();
    await rodar("enviar", async () => {
      const r = await chamarBanco<{ envio?: unknown }>("pix_enviar", { titulo_id: text(rowId(titulo)), conta_id: contaId, pedido_id: pedido.current });
      const e = receber(r.envio);
      if (!e) throw new Error("O banco não devolveu a situação do Pix. Confira o extrato antes de tentar de novo.");
      if (e.status === "pago") toast.success("Pix pago. A conta foi baixada.");
      else if (e.status === "falhou") toast.error(e.erro || "O Pix não foi enviado.");
      else if (e.status === "incerto") toast.error(e.erro || STATUS_PIX_ENVIO.incerto.ajuda);
      else toast.success(`${STATUS_PIX_ENVIO[e.status].label}.`);
    });
  };
  const consultar = (silencioso = false) => rodar("consultar", async () => {
    if (!atual) return;
    const r = await chamarBanco<{ envio?: unknown }>("pix_consultar", { envio_id: atual.id });
    const e = receber(r.envio);
    if (e && !silencioso) toast[e.status === "pago" ? "success" : "info"](e.status === "pago" ? "Pix pago. A conta foi baixada." : `${STATUS_PIX_ENVIO[e.status].label}.`);
  });
  const liberar = async () => {
    if (!atual) return;
    const ok = await confirmar({
      title: "Liberar para um novo envio?",
      description: "Faça isto somente depois de conferir no extrato do banco que este Pix não saiu da conta. Se ele tiver saído, um novo envio paga o fornecedor em dobro.",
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
  // Ao abrir um Pix em andamento com protocolo, busca a situação atual no banco uma vez.
  const consultou = useRef(false);
  useEffect(() => {
    if (consultou.current || !envio || !envio.tem_protocolo || !pixEnvioVivo(envio.status)) return;
    consultou.current = true; void consultar(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const meta = atual ? STATUS_PIX_ENVIO[atual.status] : null;
  return (
    <Dialog open onOpenChange={(o) => !o && !ocupado && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Pagar com Pix pelo banco</DialogTitle>
          <DialogDescription className="break-words">{text(titulo["descricao"])} — {formatBRL(atual && (vivo || pago) ? atual.valor : saldo)}</DialogDescription>
        </DialogHeader>

        {atual && meta && (
          <div className="space-y-2 rounded-md border p-3 text-sm" role="status" aria-label="Situação do Pix">
            <span className={cn("inline-block rounded px-2 py-0.5 text-xs font-medium", meta.cls)}>{meta.label}</span>
            <p className="text-muted-foreground">{meta.ajuda}</p>
            {atual.erro && <p className={cn("break-words", pago ? "text-warning" : "text-destructive")}>{atual.erro}</p>}
            {(vivo || pago) && atual.pix_chave && (
              <p className="break-all"><span className="text-muted-foreground">Para:</span> {atual.favorecido || nome} • {rotuloTipoPix(atual.pix_tipo)} {chavePixExibir(atual.pix_tipo as TipoPix | "", atual.pix_chave)}</p>
            )}
          </div>
        )}

        {!vivo && !pago && (
          <>
            <PagarPara nome={nome} dados={dados} forma="Pix" />
            {contas.length === 0 ? (
              <p className="text-muted-foreground bg-muted/40 rounded-md border p-3 text-xs">Nenhuma conta com integração bancária ativa. Ative em Financeiro, Contas bancárias.</p>
            ) : (
              <div className="space-y-1">
                <Label>Sai da conta</Label>
                <SearchSelect value={contaId} options={contas.map((c) => ({ value: text(rowId(c)), label: nomeConta(c) }))} placeholder="Escolha a conta" onChange={setContaId} />
              </div>
            )}
            <p className="text-muted-foreground text-xs">
              O Pix é enviado pelo valor em aberto. Se a conta exigir aprovação, ele fica aguardando no aplicativo do banco e a conta só é baixada quando o banco confirmar.
            </p>
          </>
        )}

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" disabled={!!ocupado} onClick={onClose}>Fechar</Button>
          {vivo && atual && podeLiberarPix(atual) && (
            <Button type="button" variant="outline" disabled={!!ocupado} onClick={() => void liberar()}>
              {ocupado === "liberar" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Liberar para novo envio
            </Button>
          )}
          {vivo && atual?.tem_protocolo && (
            <Button type="button" disabled={!!ocupado} onClick={() => void consultar()}>
              {ocupado === "consultar" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1 h-4 w-4" />}Atualizar situação
            </Button>
          )}
          {!vivo && !pago && (
            <Button type="button" disabled={!!ocupado || !temPix(dados) || !conta || saldo <= 0} onClick={() => void enviar()}>
              {ocupado === "enviar" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}
              {ocupado === "enviar" ? "Enviando…" : `Enviar Pix de ${formatBRL(saldo)}`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
