import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { exigirLogin } from "./auth-guard";
import { itemIaSchema, contextoFiscalSchema } from "./itens-fiscal-ia";
export const sugerirFiscalItem = createServerFn({ method: "POST" })
  .middleware([exigirLogin])
  .inputValidator((d) =>
    z
      .object({ empresaId: z.string().uuid(), item: itemIaSchema, contexto: contextoFiscalSchema })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { sugerirFiscal } = await import("./itens-fiscal-ia.server");
    return sugerirFiscal(data);
  });
