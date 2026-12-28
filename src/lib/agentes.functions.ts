import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { exigirLogin } from "./auth-guard";

/**
 * Entrega ao agente um comando que o banco já autorizou e gravou (painel ou link público do cliente).
 * Não recebe nem devolve dados do condomínio; a simulação é decidida pelo registro do comando, nunca por quem chama.
 */
export const despacharComandoAgente = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ comandoId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { despacharComando } = await import("./agentes.server");
    return despacharComando(data.comandoId);
  });

/** Diz à equipe se este ambiente já consegue falar com os agentes (sem revelar endereços ou chaves). */
export const situacaoHubAgentes = createServerFn({ method: "GET" })
  .middleware([exigirLogin])
  .handler(async () => {
    const { situacaoHub } = await import("./agentes.server");
    return situacaoHub();
  });
