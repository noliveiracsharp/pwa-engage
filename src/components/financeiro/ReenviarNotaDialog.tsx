import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Loader2, Mail, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SeletorCanalEmail } from "@/components/email/SeletorCanalEmail";
import { enviarCobrancaDireta, type CanalCobranca } from "@/lib/cobranca-envio";
import { formatBRL } from "@/lib/orcamentos";
import type { Row } from "@/lib/row";

/** Reenvia ao cliente o link seguro da fatura (nota fiscal PDF/XML + boleto/Pix) pelo motor de cobrança existente. */
export function ReenviarNotaDialog({ nota, empresaId, onClose }: { nota: Row; empresaId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [enviando, setEnviando] = useState<CanalCobranca | null>(null);
  const [canalEmail, setCanalEmail] = useState("");
  const pedidos = useRef<Partial<Record<CanalCobranca, string>>>({});
  const tituloId = String(nota["titulo_id"] ?? "");
  const enviar = async (canal: CanalCobranca) => {
    if (enviando || !tituloId) return;
    setEnviando(canal);
    try {
      const pedidoId = pedidos.current[canal] ?? crypto.randomUUID();
      pedidos.current[canal] = pedidoId;
      await enviarCobrancaDireta(tituloId, canal, pedidoId, canalEmail);
      toast.success("Envio do link da fatura aceito pelo provedor. Isso não confirma entrega ou leitura.");
      for (const key of ["cobranca-comprovacao", "cobranca-ultimos-envios", "cobranca-auditoria"]) void qc.invalidateQueries({ queryKey: [key] });
      onClose();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Não foi possível reenviar a nota."); }
    finally { setEnviando(null); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !enviando && onClose()}>
      <DialogContent className="max-h-[92dvh] w-[calc(100%-1rem)] overflow-y-auto">
        <DialogHeader><DialogTitle>Reenviar nota fiscal</DialogTitle></DialogHeader>
        <p className="text-muted-foreground text-sm">
          {nota["tipo"] === "nfe" ? "NF-e" : "NFS-e"}{nota["numero"] ? ` #${String(nota["numero"])}` : ""} — {String(nota["cliente"] ?? "")} • {formatBRL(nota["valor"])}
        </p>
        {tituloId ? (
          <>
            <p className="text-sm">Será enviado o link da fatura com os documentos disponíveis. Não é um envio do PDF como anexo; a aceitação do envio não confirma entrega ou leitura. Consulte o histórico para ver o destino e os acessos.</p>
            <SeletorCanalEmail empresaId={empresaId} finalidade="financeiro" value={canalEmail} onChange={setCanalEmail} />
          </>
        ) : (
          <p className="text-warning text-sm">Esta nota foi emitida a partir de uma Oferta, sem lançamento em Contas a Receber. Use "Ver nota fiscal (PDF)" para baixar e enviar o arquivo.</p>
        )}
        <DialogFooter>
          <Button className="min-h-11" variant="outline" disabled={!!enviando} onClick={onClose}>Cancelar</Button>
          <Button className="min-h-11" variant="outline" disabled={!tituloId || !!enviando} onClick={() => void enviar("email")}>{enviando === "email" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Mail className="mr-1 h-4 w-4" />}E-mail</Button>
          <Button className="min-h-11" disabled={!tituloId || !!enviando} onClick={() => void enviar("whatsapp")}>{enviando === "whatsapp" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <MessageCircle className="mr-1 h-4 w-4" />}WhatsApp</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
