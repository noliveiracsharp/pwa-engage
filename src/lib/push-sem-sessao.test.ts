import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

it("push exibe o aviso sem página aberta ou sessão autenticada", async () => {
  const eventos: Record<string, (e: unknown) => void> = {};
  const showNotification = vi.fn().mockResolvedValue(undefined);
  const self = {
    addEventListener: (nome: string, handler: (e: unknown) => void) => { eventos[nome] = handler; },
    registration: { showNotification },
  };
  runInNewContext(readFileSync(new URL("../../public/push-sw.js", import.meta.url), "utf8"), { self });
  let trabalho: Promise<void> | undefined;
  eventos["push"]!({
    data: { json: () => ({ titulo: "🔵 Mensagem de cliente", corpo: "Teste", url: "/atendimentos" }) },
    waitUntil: (p: Promise<void>) => { trabalho = p; },
  });
  await trabalho;
  expect(showNotification).toHaveBeenCalledTimes(1);
  expect(showNotification).toHaveBeenCalledWith("🔵 Mensagem de cliente", expect.objectContaining({ body: "Teste", data: { url: "/atendimentos" } }));
});