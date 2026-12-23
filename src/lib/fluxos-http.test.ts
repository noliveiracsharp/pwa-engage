import { describe, expect, it } from "vitest";
import { configRepeticao, executarHttp, falhaTemporaria, TEMPO_BLOCO_MS } from "./fluxos-externo";
import { saidasDoNo } from "./fluxos";
import { aplicarModelo, blocoPreenchido, dadosDoModelo, dadosModeloPadrao, modeloComNome, nomeModeloValido } from "./fluxos-http-modelos";

/** Respostas em sequência; um Error simula queda de rede. */
function api(respostas: Array<number | Error>) {
  let chamadas = 0;
  const f = (async () => {
    const r = respostas[Math.min(chamadas, respostas.length - 1)]!;
    chamadas++;
    if (r instanceof Error) throw r;
    return new Response(`corpo ${r}`, { status: r });
  }) as unknown as typeof fetch;
  return { f, chamadas: () => chamadas };
}
function relogio() {
  let t = 0;
  const esperas: number[] = [];
  return { amb: { agora: () => t, dormir: async (ms: number) => { esperas.push(ms); t += ms; } }, esperas, avancar: (ms: number) => { t += ms; } };
}
const base = { url: "https://api.exemplo.com/x", variavel: "r" };

describe("requisição HTTP — repetir se falhar", () => {
  it("sem a chave ligada faz uma única chamada e sai por falha", async () => {
    const a = api([500]); const c = relogio();
    const r = await executarHttp(base, {}, a.f, c.amb);
    expect(a.chamadas()).toBe(1);
    expect(r.saida).toBe("falha");
    expect(r.variaveis["r_tentativas"]).toBe("1");
    expect(r.variaveis["r_erro"]).toBe("HTTP 500");
  });
  it("repete erro temporário e sai por sucesso quando a API volta", async () => {
    const a = api([503, new Error("rede"), 200]); const c = relogio();
    const r = await executarHttp({ ...base, repetir: true, tentativas: 3, intervalo: 2 }, {}, a.f, c.amb);
    expect(r.saida).toBe("sucesso");
    expect(a.chamadas()).toBe(3);
    expect(c.esperas).toEqual([2000, 2000]);
    expect(r.variaveis["r_tentativas"]).toBe("3");
    expect(r.variaveis["r_erro"]).toBe("");
    expect(r.variaveis["r"]).toBe("corpo 200");
  });
  it("só sai por falha depois de esgotar as tentativas", async () => {
    const a = api([500]); const c = relogio();
    const r = await executarHttp({ ...base, repetir: true, tentativas: 2 }, {}, a.f, c.amb);
    expect(a.chamadas()).toBe(3);
    expect(r.saida).toBe("falha");
    expect(r.variaveis["r_tentativas"]).toBe("3");
  });
  it("não repete erro definitivo (400, 401, 403, 404) nem endereço inválido", async () => {
    for (const s of [400, 401, 403, 404]) {
      const a = api([s]);
      const r = await executarHttp({ ...base, repetir: true, tentativas: 3 }, {}, a.f, relogio().amb);
      expect(a.chamadas()).toBe(1);
      expect(r.saida).toBe("falha");
    }
    const a = api([200]);
    const r = await executarHttp({ url: "http://localhost/x", repetir: true }, {}, a.f, relogio().amb);
    expect(a.chamadas()).toBe(0);
    expect(r.saida).toBe("falha");
  });
  it("limita a 3 repetições e a intervalos de 1, 2 ou 5 segundos", () => {
    expect(configRepeticao({ repetir: true, tentativas: 99, intervalo: 60 })).toEqual({ repeticoes: 3, intervaloMs: 1000 });
    expect(configRepeticao({ repetir: true })).toEqual({ repeticoes: 2, intervaloMs: 1000 });
    expect(configRepeticao({ tentativas: 3 })).toEqual({ repeticoes: 0, intervaloMs: 0 });
    expect(configRepeticao({ repetir: true, tentativas: 1, intervalo: 5 })).toEqual({ repeticoes: 1, intervaloMs: 5000 });
  });
  it("para de repetir quando o tempo do bloco não comporta outra chamada", async () => {
    const c = relogio();
    let n = 0;
    const lenta = (async () => { n++; c.avancar(10_000); return new Response("x", { status: 500 }); }) as unknown as typeof fetch;
    const r = await executarHttp({ ...base, repetir: true, tentativas: 3, intervalo: 5 }, {}, lenta, c.amb);
    expect(n).toBe(2);
    expect(c.amb.agora()).toBeLessThanOrEqual(TEMPO_BLOCO_MS);
    expect(r.saida).toBe("falha");
  });
  it("classifica o que é temporário", () => {
    expect([null, 408, 429, 500, 503].map(falhaTemporaria)).toEqual([true, true, true, true, true]);
    expect([400, 401, 403, 404, 422].map(falhaTemporaria)).toEqual([false, false, false, false, false]);
  });
});

describe("requisição HTTP — seguir mesmo se falhar", () => {
  it("falha segue pela mesma saída do sucesso, com erro e status disponíveis", async () => {
    const r = await executarHttp({ ...base, sempre_seguir: true }, {}, api([404]).f, relogio().amb);
    expect(r.saida).toBe("sucesso");
    expect(r.variaveis["r_status"]).toBe("404");
    expect(r.variaveis["r_erro"]).toBe("HTTP 404");
    const q = await executarHttp({ ...base, sempre_seguir: true }, {}, api([new Error("sem rede")]).f, relogio().amb);
    expect(q.saida).toBe("sucesso");
    expect(q.variaveis["r_erro"]).toBe("sem rede");
  });
  it("o bloco mostra uma única saída, com o mesmo id das ligações existentes", () => {
    expect(saidasDoNo("http", {}).map((s) => s.id)).toEqual(["sucesso", "falha"]);
    expect(saidasDoNo("http", { sempre_seguir: true }).map((s) => s.id)).toEqual(["sucesso"]);
  });
});

describe("modelos de requisição", () => {
  const bloco = { tipo: "http", titulo: "Consulta", resumo: "x", metodo: "POST", url: "https://a.com", cabecalhos: "A: b", corpo: "{}", variavel: "cli", repetir: true, tentativas: 2, intervalo: 1 };
  it("guarda só os dados da requisição, sem título do bloco", () => {
    const d = dadosDoModelo(bloco);
    expect(d).toEqual({ metodo: "POST", url: "https://a.com", cabecalhos: "A: b", corpo: "{}", variavel: "cli", repetir: true, tentativas: 2, intervalo: 1 });
  });
  it("aplicar é cópia: substitui a requisição e limpa o que o modelo não tem", () => {
    const p = aplicarModelo({ metodo: "GET", url: "https://b.com", lixo: { a: 1 } });
    expect(p).toMatchObject({ metodo: "GET", url: "https://b.com", cabecalhos: "", corpo: "", variavel: "resposta", repetir: false, sempre_seguir: false });
    expect("lixo" in p).toBe(false);
    expect("titulo" in p).toBe(false);
  });
  it("bloco novo nasce do modelo padrão, quando existe", () => {
    const ms = [{ id: "1", nome: "A", dados: { url: "https://a.com" }, padrao: false }, { id: "2", nome: "B", dados: { url: "https://b.com", metodo: "POST" }, padrao: true }];
    expect(dadosModeloPadrao(ms)).toMatchObject({ url: "https://b.com", metodo: "POST" });
    expect(dadosModeloPadrao(ms.slice(0, 1))).toBeNull();
  });
  it("nome é obrigatório, até 80 caracteres, e repetido sem diferenciar maiúsculas", () => {
    expect(nomeModeloValido("  ")).not.toBeNull();
    expect(nomeModeloValido("x".repeat(81))).not.toBeNull();
    expect(nomeModeloValido("Consulta")).toBeNull();
    const ms = [{ id: "1", nome: "Consulta Cliente", dados: {}, padrao: false }];
    expect(modeloComNome(ms, " consulta cliente ")?.id).toBe("1");
    expect(modeloComNome(ms, "Outro")).toBeUndefined();
  });
  it("só pede confirmação quando o bloco já foi preenchido", () => {
    expect(blocoPreenchido({ url: "https://", cabecalhos: "", corpo: "" })).toBe(false);
    expect(blocoPreenchido({ url: "https://a.com" })).toBe(true);
  });
});
