/**
 * Modelos de requisição HTTP por empresa: a requisição pronta é guardada uma vez
 * e levada para qualquer fluxo como cópia independente (mudar o modelo depois
 * não altera fluxos que já estão rodando).
 */
export type ModeloHttp = { id: string; nome: string; dados: Record<string, unknown>; padrao: boolean };

/** O que faz parte da requisição; título e posição do bloco ficam de fora. */
export const CAMPOS_MODELO_HTTP = ["metodo", "url", "cabecalhos", "corpo", "variavel", "repetir", "tentativas", "intervalo", "sempre_seguir"] as const;

export const NOME_MODELO_MAX = 80;

/** Extrai do bloco só os dados da requisição. */
export function dadosDoModelo(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of CAMPOS_MODELO_HTTP) {
    const v = d[k];
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[k] = v;
  }
  return out;
}

/** Alteração a aplicar no bloco: tudo do modelo, apagando o que o modelo não define. */
export function aplicarModelo(dados: Record<string, unknown>): Record<string, unknown> {
  const limpo = dadosDoModelo(dados);
  const patch: Record<string, unknown> = {};
  for (const k of CAMPOS_MODELO_HTTP) patch[k] = limpo[k] ?? (k === "repetir" || k === "sempre_seguir" ? false : k === "metodo" ? "GET" : k === "variavel" ? "resposta" : k === "tentativas" || k === "intervalo" ? undefined : "");
  return patch;
}

export function nomeModeloValido(nome: string): string | null {
  const n = nome.trim();
  if (!n) return "Informe um nome para o modelo.";
  if (n.length > NOME_MODELO_MAX) return `O nome pode ter até ${NOME_MODELO_MAX} caracteres.`;
  return null;
}

const chave = (s: string) => s.trim().toLocaleLowerCase("pt-BR");

/** Modelo já salvo com o mesmo nome (sem diferenciar maiúsculas). */
export const modeloComNome = (modelos: ModeloHttp[], nome: string) => modelos.find((m) => chave(m.nome) === chave(nome));

/** Dados com que um bloco novo nasce: o modelo padrão da empresa, se houver. */
export const dadosModeloPadrao = (modelos: ModeloHttp[]) => {
  const p = modelos.find((m) => m.padrao);
  return p ? aplicarModelo(p.dados) : null;
};

/** O bloco já foi preenchido? (para pedir confirmação antes de trocar pelo modelo) */
export function blocoPreenchido(d: Record<string, unknown>): boolean {
  const url = String(d["url"] ?? "").trim();
  return (url !== "" && url !== "https://") || String(d["cabecalhos"] ?? "").trim() !== "" || String(d["corpo"] ?? "").trim() !== "";
}

/** Erro do banco quando o script dos modelos ainda não foi executado. */
export const modelosNaoInstalados = (msg: string) => /fn_fluxo(s)?_http_modelo|fluxos_http_modelos|schema cache|could not find the function/i.test(msg);
