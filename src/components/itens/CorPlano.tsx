import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { corPlano, PALETA_PLANO, textoSobreCor } from "@/lib/painel-carteira";
import { cn } from "@/lib/utils";

/** Cor do plano no Painel da Carteira: paleta pronta ou qualquer cor pelo código #RRGGBB. "" = cor padrão da tela. */
export function CorPlano({ value, onChange, nome, disabled }: { value: string; onChange: (cor: string) => void; nome: string; disabled?: boolean }) {
  const [texto, setTexto] = useState(value);
  useEffect(() => { setTexto(value); }, [value]);
  const invalido = texto.trim() !== "" && !corPlano(texto);
  const digitar = (t: string) => {
    setTexto(t);
    const c = corPlano(t);
    if (c || t.trim() === "") onChange(c);
  };
  const anel = "focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
  return (
    <div className="space-y-2" role="group" aria-labelledby="carteira_cor_titulo">
      <p id="carteira_cor_titulo" className="text-sm font-medium">Cor do plano</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={disabled} aria-pressed={value === ""} onClick={() => onChange("")}
          className={cn("h-8 rounded-md border px-2.5 text-xs font-medium disabled:opacity-50", anel, value === "" ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground")}>
          Padrão
        </button>
        {PALETA_PLANO.map((p) => (
          <button key={p.cor} type="button" disabled={disabled} aria-label={`Cor ${p.nome}`} title={p.nome} aria-pressed={value === p.cor}
            onClick={() => onChange(p.cor)}
            className={cn("inline-flex size-8 items-center justify-center rounded-md border border-border disabled:opacity-50", anel)}
            style={{ backgroundColor: p.cor, color: textoSobreCor(p.cor) }}>
            {value === p.cor && <Check className="size-4" />}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-end gap-2 sm:max-w-xs">
        <div>
          <Label htmlFor="carteira_cor_livre" className="mb-1.5 block text-xs text-muted-foreground">Outra cor</Label>
          <input id="carteira_cor_livre" type="color" disabled={disabled} value={(value || "#7C3AED").toLowerCase()}
            onChange={(e) => onChange(corPlano(e.target.value))}
            className={cn("block h-9 w-12 cursor-pointer rounded-md border border-input bg-transparent p-1 disabled:cursor-not-allowed disabled:opacity-50", anel)} />
        </div>
        <div className="min-w-0">
          <Label htmlFor="carteira_cor_hex" className="mb-1.5 block text-xs text-muted-foreground">Código da cor</Label>
          <Input id="carteira_cor_hex" value={texto} disabled={disabled} maxLength={7} placeholder="#7C3AED" autoComplete="off" spellCheck={false}
            aria-invalid={invalido} aria-describedby={invalido ? "carteira_cor_erro" : undefined} onChange={(e) => digitar(e.target.value)} />
        </div>
      </div>
      {invalido && <p id="carteira_cor_erro" role="alert" className="text-xs text-destructive">Use o formato #RRGGBB, por exemplo #7C3AED.</p>}
      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        No painel:
        <span className={cn("inline-flex h-7 max-w-full items-center rounded-md border px-2.5 text-xs font-semibold", !value && "border-success text-success")}
          style={value ? { backgroundColor: value, borderColor: value, color: textoSobreCor(value) } : undefined}>
          <span className="truncate">{nome || "Nome do plano"}</span>
        </span>
      </p>
    </div>
  );
}
