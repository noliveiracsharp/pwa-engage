import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatCpfCnpj } from "@/lib/input-masks";
import { chavePixExibir, linhaConta, rotuloTipoPix, temConta, temPix, type DadosBancarios } from "@/lib/dados-bancarios";

/** Copia a chave Pix do fornecedor no formato aceito pelo aplicativo do banco. */
export function copiarPixFornecedor(d: DadosBancarios, nome: string) {
  void navigator.clipboard.writeText(d.pix_chave);
  toast.success(nome ? `Chave Pix de ${nome} copiada.` : "Chave Pix copiada.");
}

/** O que mostrar conforme a forma de pagamento: Pix só a chave, Transferência só a conta, demais formas os dois. */
export function creditoDaForma(forma: string | undefined, d: DadosBancarios | null): { pix: boolean; conta: boolean; falta: string } {
  const pix = temPix(d), conta = temConta(d);
  if (forma === "Pix") return { pix, conta: false, falta: pix ? "" : "chave Pix cadastrada" };
  if (forma === "Transferência") return { pix: false, conta, falta: conta ? "" : "conta bancária cadastrada" };
  return { pix, conta, falta: pix || conta ? "" : "Pix nem conta cadastrados" };
}

/** Para quem pagar: Pix e conta do fornecedor, com cópia em um toque (Contas a Pagar). */
export function PagarPara({ nome, dados, forma, titulo = "Pagar para" }: { nome: string; dados: DadosBancarios | null; forma?: string; titulo?: string }) {
  const { pix, conta, falta } = creditoDaForma(forma, dados);
  if (!dados || falta) return (
    <p className="text-muted-foreground bg-muted/40 rounded-md border p-3 text-xs">
      {nome || "Este fornecedor"} ainda não tem {falta || "Pix nem conta cadastrados"}. Inclua em Clientes e Fornecedores, na aba Dados bancários.
    </p>
  );
  const titular = [dados.favorecido_nome, dados.favorecido_documento && formatCpfCnpj(dados.favorecido_documento)].filter(Boolean).join(" • ");
  return (
    <div className="bg-muted/40 space-y-2 rounded-md border p-3 text-sm" aria-label="Dados para pagamento">
      <p className="text-muted-foreground text-xs font-semibold uppercase tracking-wide">{titulo}</p>
      <p className="font-medium break-words">{nome || "Fornecedor"}</p>
      {pix && (
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <p className="min-w-0 break-all"><span className="text-muted-foreground">Pix ({rotuloTipoPix(dados.pix_tipo)}):</span> <strong>{chavePixExibir(dados.pix_tipo, dados.pix_chave)}</strong></p>
          <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={() => copiarPixFornecedor(dados, nome)}><Copy className="mr-1 h-4 w-4" />Copiar Pix</Button>
        </div>
      )}
      {conta && <p className="text-muted-foreground break-words">{linhaConta(dados)}</p>}
      {titular && <p className="text-muted-foreground break-words">Titular da conta: <span className="text-foreground">{titular}</span></p>}
    </div>
  );
}
