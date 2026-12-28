import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Chamada = { nome: string; args: Record<string, unknown> };
const chamadas: Chamada[] = [];
let reservados: unknown[] = [];

vi.mock("@/lib/fluxos-conversa.server", () => ({
  clienteBanco: () => ({
    rpc: async (nome: string, args: Record<string, unknown>) => {
      chamadas.push({ nome, args });
      if (nome === "agente_hub_comandos_reservar") return { data: reservados, error: null };
      return { data: { ok: true, aplicado: true }, error: null };
    },
  }),
}));
vi.mock("@/lib/push-envio.server", () => ({ segredoServidor: () => process.env["INTERFONE_WHATS_SEGREDO"] || null }));

import { despacharComando, hubConfigurado, segredoConfere } from "./agentes.server";

const CMD = "00000000-0000-0000-0000-00000000000a";
const comando = (extra: Record<string, unknown>) => ({
  comando_id: CMD, dispositivo_id: "d", diagnostico_id: "g", tipo: "RUN_DIAGNOSTIC", payload: {}, simulado: false, restaurados: [], ...extra,
});
const concluido = () => chamadas.find((c) => c.nome === "agente_hub_comando_concluir")?.args;

beforeEach(() => {
  chamadas.length = 0;
  reservados = [];
  vi.stubEnv("INTERFONE_WHATS_SEGREDO", "fixture-banco");
  vi.stubEnv("AGENTE_HUB_URL", "");
  vi.stubEnv("AGENTE_HUB_SEGREDO", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("sem a chave do servidor nada é consultado", async () => {
  vi.stubEnv("INTERFONE_WHATS_SEGREDO", "");
  expect(await despacharComando(CMD)).toEqual({ ok: false, erro: "servidor_nao_configurado" });
  expect(chamadas).toEqual([]);
});

it("comando já entregue ou inexistente não é reenviado", async () => {
  expect(await despacharComando(CMD)).toEqual({ ok: false, erro: "nao_encontrado" });
});

it("simulação só vale para comando marcado como simulado e nunca chama o serviço externo", async () => {
  const rede = vi.fn();
  vi.stubGlobal("fetch", rede);
  reservados = [comando({ simulado: true })];
  expect(await despacharComando(CMD)).toEqual({ ok: true, simulado: true });
  expect(concluido()).toMatchObject({ p_status: "executado", p_resumo: "critico" });
  expect(rede).not.toHaveBeenCalled();
});

it("comando real sem o serviço configurado falha com aviso claro, sem simular", async () => {
  reservados = [comando({})];
  expect(await despacharComando(CMD)).toEqual({ ok: false, erro: "hub_nao_configurado" });
  expect(concluido()).toMatchObject({ p_status: "erro", p_resumo: null });
});

it("comando real vai ao serviço com a chave; sem resposta fica como incerto e não repete", async () => {
  vi.stubEnv("AGENTE_HUB_URL", "https://hub.exemplo.test/");
  vi.stubEnv("AGENTE_HUB_SEGREDO", "fixture-hub");
  expect(hubConfigurado()).toEqual({ url: "https://hub.exemplo.test", segredo: "fixture-hub" });
  const rede = vi.fn(async () => new Response("{}", { status: 202 }));
  vi.stubGlobal("fetch", rede);
  reservados = [comando({ tipo: "RESTART_SERVICE", payload: { servico: "W3SVC" } })];
  expect(await despacharComando(CMD)).toEqual({ ok: true, simulado: false });
  const [url, opcoes] = rede.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("https://hub.exemplo.test/api/agente/comando");
  expect((opcoes.headers as Record<string, string>)["x-agente-secret"]).toBe("fixture-hub");
  expect(JSON.parse(String(opcoes.body))).toMatchObject({ comando_id: CMD, tipo: "RESTART_SERVICE", payload: { servico: "W3SVC" } });
  expect(concluido()).toBeUndefined();

  chamadas.length = 0;
  const queda = vi.fn(async () => { throw new Error("rede"); });
  vi.stubGlobal("fetch", queda);
  expect(await despacharComando(CMD)).toEqual({ ok: false, erro: "hub_indisponivel" });
  expect(queda).toHaveBeenCalledTimes(1);
  expect(concluido()).toMatchObject({ p_status: "timeout" });
});

it("chave do serviço externo: só o valor exato confere", async () => {
  expect(await segredoConfere("abc", "abc")).toBe(true);
  expect(await segredoConfere("abd", "abc")).toBe(false);
  expect(await segredoConfere("", "abc")).toBe(false);
  expect(await segredoConfere("abc", "")).toBe(false);
});
