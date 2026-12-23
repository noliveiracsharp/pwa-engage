import { CAMPOS_CNPJ } from "@/lib/fluxos";
import { fetchCnpj } from "@/lib/cnpj";
/**
 * Blocos que o motor puro não executa: Requisição HTTP e JavaScript.
 * Roda no servidor (webhook). JavaScript usa o interpretador Sval (sem eval, isolado).
 */
import Sval from "sval";
import { interpolar, paraTexto, valorVar, type NoFluxo } from "@/lib/fluxos-motor";

export type ResultadoExterno = { saida: string; variaveis: Record<string, string>; erro?: string; mensagem?: string; campos?: { chave: string; valor: string }[] };

const HOST_BLOQUEADO = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[?::1\]?$)/i;

/** "Chave: valor" por linha. */
export function lerCabecalhos(texto: string, vars: Record<string, string>) {
  const h: Record<string, string> = {};
  for (const linha of texto.split("\n")) {
    const i = linha.indexOf(":");
    if (i > 0) h[linha.slice(0, i).trim()] = interpolar(linha.slice(i + 1).trim(), vars);
  }
  return h;
}

/** Tempo máximo de cada chamada e do bloco inteiro (com as repetições), para a conversa não ficar presa. */
export const TEMPO_CHAMADA_MS = 10_000;
export const TEMPO_BLOCO_MS = 30_000;
export const MAX_REPETICOES = 3;
const INTERVALOS_S = [1, 2, 5];

/** Lê a configuração "repetir se falhar" do bloco, sempre dentro dos limites. */
export function configRepeticao(d: Record<string, unknown>): { repeticoes: number; intervaloMs: number } {
  if (d["repetir"] !== true) return { repeticoes: 0, intervaloMs: 0 };
  const n = Math.trunc(Number(d["tentativas"]));
  const i = Number(d["intervalo"]);
  return {
    repeticoes: Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_REPETICOES) : 2,
    intervaloMs: (INTERVALOS_S.includes(i) ? i : 1) * 1000,
  };
}

/** Só vale repetir o que pode dar certo na próxima: sem resposta, tempo esgotado, 408, 429 e 5xx. */
export const falhaTemporaria = (status: number | null) => status === null || status === 408 || status === 429 || status >= 500;

type Ambiente = { dormir: (ms: number) => Promise<void>; agora: () => number };
const AMBIENTE: Ambiente = { dormir: (ms) => new Promise((r) => setTimeout(r, ms)), agora: () => Date.now() };

/**
 * Requisição HTTP com tratamento de erro no próprio bloco:
 * repete falhas temporárias (try), sai por "falha" quando as tentativas acabam (catch)
 * ou segue sempre pela mesma saída quando `sempre_seguir` está ligado (finally).
 */
export async function executarHttp(d: Record<string, unknown>, vars: Record<string, string>, f: typeof fetch = fetch, amb: Ambiente = AMBIENTE): Promise<ResultadoExterno> {
  const variavel = String(d["variavel"] || "resposta");
  const novas = { ...vars };
  const saidaFalha = d["sempre_seguir"] === true ? "sucesso" : "falha";
  let tentativas = 0;
  const falhar = (msg: string, erro?: string): ResultadoExterno => {
    novas[`${variavel}_erro`] = msg;
    novas[`${variavel}_tentativas`] = String(tentativas);
    return { saida: saidaFalha, variaveis: novas, ...(erro ? { erro } : {}) };
  };
  let url: URL; let metodo: string; let headers: Record<string, string>; let corpo: string | undefined;
  try {
    url = new URL(interpolar(String(d["url"] ?? ""), vars));
    if (!/^https?:$/.test(url.protocol) || HOST_BLOQUEADO.test(url.hostname)) throw new Error("Endereço não permitido");
    metodo = String(d["metodo"] || "GET").toUpperCase();
    headers = lerCabecalhos(String(d["cabecalhos"] ?? ""), vars);
    corpo = metodo === "GET" || metodo === "DELETE" ? undefined : interpolar(String(d["corpo"] ?? ""), vars) || undefined;
    if (corpo && !Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) headers["Content-Type"] = "application/json";
  } catch (e) {
    // Endereço inválido não melhora tentando de novo.
    const msg = e instanceof Error ? e.message : String(e);
    return falhar(msg, msg);
  }
  const { repeticoes, intervaloMs } = configRepeticao(d);
  const inicio = amb.agora();
  for (;;) {
    tentativas++;
    let status: number | null = null;
    let erro = "";
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), TEMPO_CHAMADA_MS);
      const resp = await f(url.toString(), { method: metodo, headers, body: corpo ?? null, signal: ctrl.signal }).finally(() => clearTimeout(t));
      status = resp.status;
      novas[variavel] = (await resp.text()).slice(0, 100_000);
      novas[`${variavel}_status`] = String(status);
      if (resp.ok) {
        novas[`${variavel}_erro`] = "";
        novas[`${variavel}_tentativas`] = String(tentativas);
        return { saida: "sucesso", variaveis: novas };
      }
    } catch (e) {
      erro = e instanceof Error ? e.message : String(e);
    }
    const cabeNoTempo = amb.agora() - inicio + intervaloMs + TEMPO_CHAMADA_MS <= TEMPO_BLOCO_MS;
    if (tentativas > repeticoes || !falhaTemporaria(status) || !cabeNoTempo) {
      return erro ? falhar(erro, erro) : falhar(`HTTP ${status}`);
    }
    await amb.dormir(intervaloMs);
  }
}

export function executarCodigo(d: Record<string, unknown>, vars: Record<string, string>): ResultadoExterno {
  const novas = { ...vars };
  try {
    const input: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(vars)) input[k] = valorVar(v);
    const s = new Sval({ ecmaVer: "latest", sandBox: true });
    s.import({ input });
    s.run(`exports.__r = (function(){\n${String(d["codigo"] ?? "")}\n})();`);
    const r = (s.exports as Record<string, unknown>)["__r"];
    if (r && typeof r === "object" && !Array.isArray(r)) {
      for (const [k, v] of Object.entries(r)) novas[k] = paraTexto(v);
    } else if (r !== undefined) {
      novas["resultado"] = paraTexto(r);
    }
    return { saida: "sucesso", variaveis: novas };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    novas["erro_codigo"] = msg;
    return { saida: "erro", variaveis: novas, erro: msg };
  }
}

export async function executarIA(d: Record<string, unknown>, vars: Record<string, string>): Promise<ResultadoExterno> {
  const novas = { ...vars };
  try {
    const { perguntarIA } = await import("@/lib/fluxos-ia.server");
    const r = await perguntarIA(d, vars);
    novas["resposta_ia"] = r.texto;
    return r.naoSabe ? { saida: "nao_sabe", variaveis: novas } : { saida: "respondeu", variaveis: novas, mensagem: r.texto };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    novas["erro_ia"] = msg;
    return { saida: "nao_sabe", variaveis: novas, erro: msg };
  }
}


/** Lê a resposta da BrasilAPI/Minha Receita e devolve variáveis com prefixo. */
export function variaveisCnpj(j: Record<string, unknown>, prefixo: string): Record<string, string> {
  const t = (v: unknown) => (v == null ? "" : String(v).trim());
  const end = [t(j["descricao_tipo_de_logradouro"]), t(j["logradouro"])].filter(Boolean).join(" ");
  const tel = t(j["ddd_telefone_1"]).replace(/\D/g, "");
  const v: Record<(typeof CAMPOS_CNPJ)[number], string> = {
    cnpj: t(j["cnpj"]).replace(/\D/g, ""),
    razao_social: t(j["razao_social"]),
    nome_fantasia: t(j["nome_fantasia"]) || t(j["razao_social"]),
    situacao: t(j["descricao_situacao_cadastral"]),
    cidade: t(j["municipio"]),
    uf: t(j["uf"]),
    endereco: [end, t(j["numero"]), t(j["complemento"])].filter(Boolean).join(", "),
    bairro: t(j["bairro"]),
    cep: t(j["cep"]).replace(/\D/g, ""),
    telefone: tel,
    email: t(j["email"]).toLowerCase(),
    atividade: t(j["cnae_fiscal_descricao"]),
  };
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) out[`${prefixo}_${k}`] = val;
  return out;
}

export async function executarCnpj(d: Record<string, unknown>, vars: Record<string, string>, consultar: (cnpj: string) => Promise<Response> = fetchCnpj): Promise<ResultadoExterno> {
  const origem = String(d["origem"] || "cnpj").replace(/[{}\s]/g, "");
  const prefixo = String(d["prefixo"] || "empresa").replace(/[^a-zA-Z0-9_]/g, "") || "empresa";
  const novas = { ...vars };
  const digitos = String(vars[origem] ?? "").replace(/\D/g, "");
  if (digitos.length !== 14) {
    novas[`${prefixo}_erro`] = "CNPJ deve ter 14 dígitos";
    return { saida: "nao_encontrado", variaveis: novas };
  }
  try {
    const r = await consultar(digitos);
    if (!r.ok) { novas[`${prefixo}_erro`] = `CNPJ não encontrado (${r.status})`; return { saida: "nao_encontrado", variaveis: novas }; }
    const j = (await r.json()) as Record<string, unknown>;
    Object.assign(novas, variaveisCnpj(j, prefixo));
    novas[`${prefixo}_erro`] = "";
    const campos = d["salvar_contato"] === true
      ? CAMPOS_CNPJ.map((c) => ({ chave: c, valor: novas[`${prefixo}_${c}`] ?? "" })).filter((c) => c.valor)
      : undefined;
    return { saida: "encontrado", variaveis: novas, ...(campos ? { campos } : {}) };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    novas[`${prefixo}_erro`] = msg;
    return { saida: "nao_encontrado", variaveis: novas, erro: msg };
  }
}

export function executarExterno(no: NoFluxo, vars: Record<string, string>) {
  const tipo = no.data?.tipo ?? no.type;
  if (tipo === "http") return executarHttp(no.data, vars);
  if (tipo === "cnpj") return executarCnpj(no.data, vars);
  if (tipo === "ia") return executarIA(no.data, vars);
  return Promise.resolve(executarCodigo(no.data, vars));
}
