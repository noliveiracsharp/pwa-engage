import { describe, expect, it } from "vitest";
import { conduzirFluxo, type ConducaoFluxo, type Recebido } from "./fluxos-conversa.server";
import type { ConexaoFluxo, NoFluxo } from "./fluxos-motor";

const nos: NoFluxo[] = [
  { id: "inicio", data: { tipo: "gatilho" } },
  { id: "menu", data: { tipo: "menu", texto: "Como podemos ajudar?", opcoes: "Financeiro\nSuporte" } },
  { id: "fila", data: { tipo: "atribuir", quadro_id: "quadro-fin", etapa_id: "", prioridade: "" } },
  { id: "guia", data: { tipo: "mensagem", texto: "Veja o guia", midia_url: "https://site.com/guia.pdf", midia_tipo: "documento" } },
  { id: "fim", data: { tipo: "encerrar", texto: "Até logo!" } },
];
const conexoes: ConexaoFluxo[] = [
  { source: "inicio", target: "menu" },
  { source: "menu", target: "fila", sourceHandle: "op-0" },
  { source: "menu", target: "guia", sourceHandle: "op-1" },
  { source: "guia", target: "fim" },
];

type Chamada = { fn: string; args: Record<string, unknown> };
function cenario(execucao: Recebido["execucao"], texto: string) {
  const chamadas: Chamada[] = [];
  const db = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      chamadas.push({ fn, args });
      const acao = String(args["p_acao"] ?? "");
      return { data: acao === "mensagem" ? { id: `msg-${chamadas.length}` } : { ok: true }, error: null };
    },
  };
  const p: ConducaoFluxo = {
    db: db as never, k: "a".repeat(40), texto, tipo: "texto", telefone: "", nome: "Carlos",
    recebido: { atendimento_id: "at-1", telefone: "", protocolo: "2026-1", instancia: { id: "inst", tipo: "chat" }, fluxo: { id: "fluxo-1", nos, conexoes }, execucao },
  };
  const acoes = (nome: string) => chamadas.filter((c) => c.fn === "fluxo_webhook_acao" && c.args["p_acao"] === nome).map((c) => c.args["p_dados"] as Record<string, unknown>);
  return { p, chamadas, acoes };
}

describe("condução do fluxo no chat do site", () => {
  it("abre a conversa com o menu e fica aguardando a escolha", async () => {
    const c = cenario(null, "");
    await conduzirFluxo(c.p);
    expect(c.acoes("modo")).toEqual([{ modo: "IA" }]);
    expect(c.acoes("mensagem").map((m) => m["texto"])).toEqual(["Como podemos ajudar?\n1. Financeiro\n2. Suporte"]);
    expect(c.acoes("status_envio")).toEqual([{ id: "msg-2", status: "enviado" }]);
    const exec = c.acoes("execucao").at(-1);
    expect(exec).toMatchObject({ id: null, fluxo_id: "fluxo-1", no_atual: "menu", status: "aguardando" });
    expect((exec?.["variaveis"] as Record<string, string>)["nome"]).toBe("Carlos");
  });

  it("a escolha do visitante leva o chamado para a fila da equipe", async () => {
    const c = cenario({ id: "exec-1", no_atual: "menu", status: "aguardando", variaveis: {} }, "1. Financeiro");
    await conduzirFluxo(c.p);
    const fila = c.chamadas.find((x) => x.fn === "fluxo_webhook_fila");
    expect(fila?.args["p_atendimento"]).toBe("at-1");
    expect((fila?.args["p_dados"] as Record<string, unknown>)["quadro_id"]).toBe("quadro-fin");
    expect(c.acoes("modo")).toEqual([]);
    expect(c.acoes("execucao").at(-1)).toMatchObject({ id: "exec-1", status: "finalizado" });
  });

  it("anexo do fluxo chega ao visitante como link e a conversa é encerrada", async () => {
    const c = cenario({ id: "exec-1", no_atual: "menu", status: "aguardando", variaveis: {} }, "2");
    await conduzirFluxo(c.p);
    expect(c.acoes("mensagem").map((m) => m["texto"])).toEqual(["Veja o guia\nhttps://site.com/guia.pdf", "Até logo!"]);
    expect(c.chamadas.some((x) => x.fn === "atendimento_webhook_encerrar")).toBe(true);
  });

  it("opção inexistente repete o menu sem transferir", async () => {
    const c = cenario({ id: "exec-1", no_atual: "menu", status: "aguardando", variaveis: {} }, "9");
    await conduzirFluxo(c.p);
    expect(String(c.acoes("mensagem")[0]?.["texto"])).toContain("1. Financeiro");
    expect(c.chamadas.some((x) => x.fn === "fluxo_webhook_fila")).toBe(false);
    expect(c.acoes("execucao").at(-1)).toMatchObject({ no_atual: "menu", status: "aguardando" });
  });
});
