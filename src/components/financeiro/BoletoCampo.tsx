import { useId, useRef, useState } from "react";
import { FileUp, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatarLinhaDigitavel, lerBoleto, lerTextoConta, type BoletoLido, type ContaLida } from "@/lib/conta-importacao";
import { formatBRL } from "@/lib/orcamentos";
import { textoDoPdf } from "@/lib/pdf-texto";

const dataBR = (iso: string) => iso.split("-").reverse().join("/");

/** Linha digitável do boleto na conta a pagar: confere os dígitos ao digitar ou colar, mostra valor e vencimento
 *  do boleto e lê o número direto do PDF. Nunca altera a conta sozinho quando ela já tem valor: oferece o botão. */
export function BoletoCampo({ value, onChange, disabled, valorConta, vencimentoConta, onUsar, onPdf, permitirUsar = true }: {
  value: string; onChange: (v: string) => void; disabled?: boolean; valorConta: number; vencimentoConta: string;
  onUsar: (b: BoletoLido) => void; onPdf?: (c: ContaLida) => void;
  permitirUsar?: boolean;
}) {
  const id = useId();
  const arquivo = useRef<HTMLInputElement>(null);
  const [lendo, setLendo] = useState(false);
  const [aviso, setAviso] = useState<{ erro: boolean; texto: string } | null>(null);
  const [sobre, setSobre] = useState(false);
  const podeLer = !disabled && !lendo;
  const lido = lerBoleto(value);
  const boleto = lido && "boleto" in lido ? lido.boleto : null;
  const erro = lido && "erro" in lido ? lido.erro : "";
  const difere = !!boleto && ((!!boleto.valor && Math.abs(boleto.valor - valorConta) > 0.005) || (!!boleto.vencimento && boleto.vencimento !== vencimentoConta));

  const lerPdf = async (f: File | undefined) => {
    if (!f) return;
    if (f.type !== "application/pdf" && !/\.pdf$/i.test(f.name)) return setAviso({ erro: true, texto: "Escolha um arquivo PDF. Para foto ou imagem do boleto, digite ou cole os números." });
    if (f.size > 15 * 1024 * 1024) return setAviso({ erro: true, texto: "Arquivo muito grande (máx. 15 MB)." });
    setLendo(true); setAviso(null);
    try {
      const conta = lerTextoConta(await textoDoPdf(f));
      if (!conta.linhaDigitavel) return setAviso({ erro: true, texto: `Não encontramos a linha digitável em "${f.name}". Digite ou cole os números do boleto.` });
      onChange(formatarLinhaDigitavel(conta.linhaDigitavel)); onPdf?.(conta);
      setAviso({ erro: false, texto: `Linha digitável lida de "${f.name}". Confira o valor e o vencimento.` });
      toast.success("Linha digitável lida do PDF. Confira o valor e o vencimento.");
    } catch (e) {
      const senha = (e as { name?: string } | null)?.name === "PasswordException";
      setAviso({ erro: true, texto: senha ? "Este PDF é protegido por senha. Abra o arquivo, copie a linha digitável e cole aqui." : "Não foi possível ler este PDF. Digite ou cole os números do boleto." });
    } finally { setLendo(false); }
  };

  return (
    <div className={`space-y-1 rounded-md ${sobre ? "ring-2 ring-ring ring-offset-2 ring-offset-background" : ""}`}
      onDragOver={(e) => { if (!podeLer) return; e.preventDefault(); setSobre(true); }}
      onDragLeave={() => setSobre(false)}
      onDrop={(e) => { if (!podeLer) return; e.preventDefault(); setSobre(false); void lerPdf(e.dataTransfer.files[0]); }}>
      <Label htmlFor={id}>Linha digitável ou código de barras do boleto</Label>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <Input id={id} value={value} disabled={disabled} inputMode="numeric" autoComplete="off" spellCheck={false} className="min-w-0 font-mono text-xs"
          placeholder="Cole ou digite os números do boleto" aria-invalid={!!erro} aria-describedby={`${id}-ajuda`}
          onChange={(e) => { setAviso(null); onChange(e.target.value); }}
          onBlur={() => { if (boleto) onChange(formatarLinhaDigitavel(boleto.linha)); }} />
        {!disabled && (
          <div className="justify-self-start">
            <input ref={arquivo} type="file" accept="application/pdf,.pdf" aria-label="Arquivo PDF do boleto" disabled={lendo} hidden
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void lerPdf(f); }} />
            <Button type="button" variant="outline" disabled={lendo} autoLock={false} className="select-none"
              onClick={() => arquivo.current?.click()}>
              {lendo ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <FileUp className="mr-1 h-4 w-4" />} {lendo ? "Lendo PDF…" : "Ler do PDF"}
            </Button>
          </div>
        )}
      </div>
      <div id={`${id}-ajuda`} role="status" aria-live="polite" className="text-xs">
        {erro && <p className="text-destructive">{erro}</p>}
        {aviso && <p className={aviso.erro ? "text-destructive" : "text-muted-foreground"}>{aviso.texto}</p>}
        {boleto && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-muted-foreground">
              {boleto.tipo === "boleto" ? "Boleto" : "Conta de consumo ou tributo"}
              {boleto.valor ? ` de ${formatBRL(boleto.valor)}` : " sem valor no código"}
              {boleto.vencimento ? `, vencimento em ${dataBR(boleto.vencimento)}` : ""}.
            </p>
            {!disabled && permitirUsar && difere && (
              <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => onUsar(boleto)}>Usar valor e vencimento do boleto</Button>
            )}
          </div>
        )}
        {!lido && !disabled && !aviso && <p className="text-muted-foreground">Com a linha digitável, a conta pode ser paga direto pelo banco. Você também pode arrastar o PDF do boleto para cá.</p>}
      </div>
    </div>
  );
}
