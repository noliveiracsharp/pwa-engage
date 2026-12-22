import * as React from "react";
import { flushSync } from "react-dom";
import { Input } from "@/components/ui/input";
import { formatadores, idiomaAtual, useIdioma, type Idioma } from "@/lib/i18n";

export function formatarMoeda(n: number, idioma: Idioma = idiomaAtual(), casasDecimais: 2 | 4 = 2): string {
  if (casasDecimais === 2) return formatadores(idioma).moeda(Number.isFinite(n) ? n : 0);
  return new Intl.NumberFormat(idioma, {
    style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: casasDecimais,
  }).format(Number.isFinite(n) ? n : 0);
}

/** Converte o texto digitado (máscara por centavos) em número. */
export function moedaDeDigitos(texto: string): number {
  const digitos = texto.replace(/\D/g, "");
  return digitos ? Number(digitos) / 100 : 0;
}

/** Preços unitários usam separador explícito, não máscara de centavos. null recusa entradas inválidas. */
export function precoDeTexto(texto: string): string | null {
  const limpo = texto.trim().replace(/^R\$\s*/, "").replace(/\s/g, "");
  const normalizado = limpo.includes(",") && limpo.includes(".")
    ? limpo.lastIndexOf(",") > limpo.lastIndexOf(".")
      ? limpo.replace(/\./g, "").replace(",", ".")
      : limpo.replace(/,/g, "")
    : limpo.replace(",", ".");
  if (!/^\d*(?:\.\d{0,4})?$/.test(normalizado)) return null;
  return normalizado === "" ? "" : String(Number(normalizado === "." ? "0" : normalizado));
}

type Props = Omit<React.ComponentProps<"input">, "value" | "onChange" | "type"> & {
  value: string | number | null | undefined;
  onChange: (valor: string) => void;
  casasDecimais?: 2 | 4;
};

/** Campo em reais: idioma altera só a apresentação; devolve o número como texto ("12280.7"). */
export function InputMoeda({ value, onChange, casasDecimais = 2, ...rest }: Props) {
  const { idioma } = useIdioma();
  const [rascunho, setRascunho] = React.useState<string | null>(null);
  const n = typeof value === "number" ? value : Number(String(value ?? "").replace(",", "."));
  return (
    <Input
      {...rest}
      type="text"
      inputMode={casasDecimais === 4 ? "decimal" : "numeric"}
      className={`tabular-nums text-right ${rest.className ?? ""}`}
      value={casasDecimais === 4 && rascunho !== null ? rascunho : formatarMoeda(n, idioma, casasDecimais)}
      onChange={(e) => {
        if (casasDecimais === 2) { onChange(String(moedaDeDigitos(e.target.value))); return; }
        const valor = precoDeTexto(e.target.value);
        if (valor !== null) { setRascunho(e.target.value); onChange(valor); }
      }}
      onFocus={(e) => {
        const el = e.currentTarget;
        if (casasDecimais === 4) {
          flushSync(() => setRascunho(value === "" || value == null ? "" : new Intl.NumberFormat(idioma, {
            useGrouping: false, maximumFractionDigits: 4,
          }).format(Number.isFinite(n) ? n : 0)));
          el.select();
        } else requestAnimationFrame(() => el.setSelectionRange(el.value.length, el.value.length));
        rest.onFocus?.(e);
      }}
      onBlur={(e) => { setRascunho(null); rest.onBlur?.(e); }}
    />
  );
}
