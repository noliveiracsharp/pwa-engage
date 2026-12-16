import { useId, useState } from "react";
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
  const [lendo, setLendo] = useState(false);
  const lido = lerBoleto(value);
  const boleto = lido && "boleto" in lido ? lido.boleto : null;
  const erro = lido && "erro" in lido ? lido.erro : "";
  const difere = !!boleto && ((!!boleto.valor && Math.abs(boleto.valor - valorConta) > 0.005) || (!!boleto.vencimento && boleto.vencimento !== vencimentoConta));

  const lerPdf = async (f: File) => {
    if (f.size > 15 * 1024 * 1024) return void toast.error("Arquivo muito grande (máx. 15 MB).");
    setLendo(true);
    try {
      const conta = lerTextoConta(await textoDoPdf(f));
      if (!conta.linhaDigitavel) return void toast.error("Não encontramos a linha digitável neste PDF. Digite ou cole os números do boleto.");
      onChange(formatarLinhaDigitavel(conta.linhaDigitavel)); onPdf?.(conta);
      toast.success("Linha digitável lida do PDF. Confira o valor e o vencimento.");
    } catch { toast.error("Não foi possível ler este PDF. Digite ou cole os números do boleto."); }
    finally { setLendo(false); }
  };

  return (
    <div className="space-y-1">
      <Label htmlFor={id}>Linha digitável ou código de barras do boleto</Label>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <Input id={id} value={value} disabled={disabled} inputMode="numeric" autoComplete="off" spellCheck={false} className="min-w-0 font-mono text-xs"
          placeholder="Cole ou digite os números do boleto" aria-invalid={!!erro} aria-describedby={`${id}-ajuda`}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => { if (boleto) onChange(formatarLinhaDigitavel(boleto.linha)); }} />
        {!disabled && (
          <label className="relative inline-flex h-9 items-center justify-self-start rounded-md border px-3 text-sm font-medium focus-within:ring-2 focus-within:ring-ring">
            {lendo ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <FileUp className="mr-1 h-4 w-4" />} {lendo ? "Lendo PDF…" : "Ler do PDF"}
            <input type="file" accept="application/pdf,.pdf" aria-label="Ler do PDF" disabled={lendo}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void lerPdf(f); }} />
          </label>
        )}
      </div>
      <div id={`${id}-ajuda`} role="status" aria-live="polite" className="text-xs">
        {erro && <p className="text-destructive">{erro}</p>}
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
        {!lido && !disabled && <p className="text-muted-foreground">Com a linha digitável, a conta pode ser paga direto pelo banco.</p>}
      </div>
    </div>
  );
}
