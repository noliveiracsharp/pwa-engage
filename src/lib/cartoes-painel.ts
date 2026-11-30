import { z } from "zod";
import type { Row } from "@/lib/row";

/** No PAN is needed or stored, including for cancelled cards. */
export const finalCartaoSchema = z.string().trim().regex(/^\d{4}$/, "Informe somente os 4 últimos dígitos do cartão.");

/** Never guess between two cards with the same ending, nor replace an unknown ending. */
export function cartaoDaFatura(cartoes: Row[], final4: string | null): Row | undefined {
  const candidatos = final4
    ? cartoes.filter((c) => String(c["final4"] ?? "") === final4)
    : cartoes;
  return candidatos.length === 1 ? candidatos[0] : undefined;
}

const linhaSchema = z.record(z.string(), z.unknown());
export const painelCartoesSchema = z.object({ cartoes: z.array(linhaSchema), titulos: z.array(linhaSchema), contas: z.array(linhaSchema) });

export function quantidadeLancamentos(t: Row): number {
  return t["quantidade"] === undefined ? 1 : Number(t["quantidade"]);
}