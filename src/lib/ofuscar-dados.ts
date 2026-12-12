/**
 * Detecção e ofuscação de dados sensíveis escritos numa mensagem.
 *
 * Regra de ouro: nada é reescrito automaticamente. O texto detectado é mostrado
 * ao atendente, que decide ofuscar. Por isso as funções abaixo são puras e
 * devolvem exatamente o que seria alterado, item por item.
 *
 * Ordem de detecção (a primeira que consome o trecho vale):
 * cartão → telefone → CNPJ → CPF → e-mail. Links inteiros são protegidos:
 * ofuscar dentro de uma URL quebraria o botão "Acesse" e o link do Portal.
 */

export type TipoSensivel = "senha" | "cartao" | "telefone" | "cnpj" | "cpf" | "email";

export type ItemSensivel = {
  tipo: TipoSensivel;
  /** Trecho exatamente como foi escrito. */
  original: string;
  /** Versão ofuscada que entraria no lugar. */
  ofuscado: string;
  inicio: number;
  fim: number;
};

export const ROTULO_TIPO: Record<TipoSensivel, string> = {
  senha: "senha",
  cartao: "número de cartão",
  telefone: "telefone",
  cnpj: "CNPJ",
  cpf: "CPF",
  email: "e-mail",
};

const RE_URL = /https?:\/\/\S+/g;
/** "senha: abc123" — o valor vai embora, o rótulo fica para o cliente saber do que se trata. */
const RE_SENHA = /\b(senha|password|passwd|pwd|pin)\s*[:=]\s*[^\s,;.!?()]+/gi;
const RE_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z]{2,})+/g;
/** 4 grupos de 4 dígitos com espaço/hífen, ou 15-16 dígitos seguidos (Amex/Visa/Master). */
const RE_CARTAO = /\b(?:\d{4}[- ]){3}\d{4}\b|\b\d{15,16}\b/g;
const RE_TELEFONE = /(?:\+?55[\s.-]?)?\(?\d{2}\)?[\s.-]?\d{4,5}[\s.-]?\d{4}(?!\d)/g;
const RE_CNPJ = /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b|\b\d{14}\b/g;
/** Só a forma com máscara: 11 dígitos soltos são confundíveis com telefone com DDD. */
const RE_CPF = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g;

const digitos = (v: string) => v.replace(/\D/g, "");

/** senha: **** — mantém o rótulo e esconde o valor. */
export function ofuscarSenha(v: string): string {
  const i = v.search(/[:=]/);
  if (i < 0) return v;
  return `${v.slice(0, i + 1)} ****`;
}

export function ofuscarEmail(e: string): string {
  const i = e.lastIndexOf("@");
  if (i < 0) return e;
  const local = e.slice(0, i);
  const dominio = e.slice(i + 1);
  if (!local || !dominio) return e;
  const primeiro = local[0] ?? "";
  const ultimo = local.length > 2 ? local[local.length - 1] : "";
  return `${primeiro}*****${ultimo}@${dominio}`;
}

/** 123.456.***-78 — some o meio e os dígitos verificadores. */
export function ofuscarCpf(v: string): string {
  const d = digitos(v);
  if (d.length !== 11) return v;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.***-${d.slice(9)}`;
}

/** 12.345.*** na raiz e 0001-** na filial — esconde o meio e os verificadores. */
export function ofuscarCnpj(v: string): string {
  const d = digitos(v);
  if (d.length !== 14) return v;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.***/${d.slice(8, 12)}-**`;
}

/** (11) 9****-5678 — mantém o DDD e os 4 últimos. */
export function ofuscarTelefone(v: string): string {
  let d = digitos(v);
  let prefixo = "";
  if (d.length >= 12 && d.startsWith("55")) {
    prefixo = "55 ";
    d = d.slice(2);
  }
  if (d.length < 8) return v;
  const ddd = d.slice(0, 2);
  const resto = d.slice(2);
  const final = resto.slice(-4);
  const visivel = resto.slice(0, Math.max(0, resto.length - 8));
  return `${prefixo}(${ddd}) ${visivel}****-${final}`;
}

/** **** **** **** 4321 — só os 4 últimos. */
export function ofuscarCartao(v: string): string {
  const d = digitos(v);
  if (d.length < 13) return v;
  return `**** **** **** ${d.slice(-4)}`;
}

const OFUSCAR: Record<TipoSensivel, (v: string) => string> = {
  senha: ofuscarSenha,
  cartao: ofuscarCartao,
  telefone: ofuscarTelefone,
  cnpj: ofuscarCnpj,
  cpf: ofuscarCpf,
  email: ofuscarEmail,
};

/**
 * Encontra os dados sensíveis escritos em `texto`, sem repetir trechos:
 * o padrão que vier primeiro na ordem de detecção consome o trecho.
 * Devolve os itens na ordem em que aparecem na mensagem.
 */
export function detectarSensiveis(texto: string): ItemSensivel[] {
  if (!texto) return [];
  const ocupado: boolean[] = new Array(texto.length).fill(false);
  // Links inteiros nunca são ofuscados: quebraria o botão "Acesse" e o Portal.
  for (const m of texto.matchAll(RE_URL)) {
    for (let i = m.index; i < m.index + m[0].length; i++) ocupado[i] = true;
  }
  const achados: ItemSensivel[] = [];
  for (const [tipo, re] of [
    ["senha", RE_SENHA],
    ["cartao", RE_CARTAO],
    ["telefone", RE_TELEFONE],
    ["cnpj", RE_CNPJ],
    ["cpf", RE_CPF],
    ["email", RE_EMAIL],
  ] as [TipoSensivel, RegExp][]) {
    re.lastIndex = 0;
    for (const m of texto.matchAll(re)) {
      const inicio = m.index;
      const fim = inicio + m[0].length;
      if (ocupado.slice(inicio, fim).some(Boolean)) continue;
      const ofuscado = OFUSCAR[tipo](m[0]);
      if (ofuscado === m[0]) continue;
      for (let i = inicio; i < fim; i++) ocupado[i] = true;
      achados.push({ tipo, original: m[0], ofuscado, inicio, fim });
    }
  }
  return achados.sort((a, b) => a.inicio - b.inicio);
}

/**
 * Reescreve a mensagem substituindo cada dado sensível pela versão ofuscada.
 * Sem itens detectados, devolve o texto original (mesma referência).
 */
export function ofuscarTexto(texto: string): { texto: string; itens: ItemSensivel[] } {
  const itens = detectarSensiveis(texto);
  if (!itens.length) return { texto, itens };
  let saida = "";
  let cursor = 0;
  for (const it of itens) {
    saida += texto.slice(cursor, it.inicio) + it.ofuscado;
    cursor = it.fim;
  }
  return { texto: saida + texto.slice(cursor), itens };
}

/** Resumo curto para o aviso na tela: "1 e-mail e 1 CPF". */
export function descreverSensiveis(itens: ItemSensivel[]): string {
  const contagem = new Map<TipoSensivel, number>();
  for (const it of itens) contagem.set(it.tipo, (contagem.get(it.tipo) ?? 0) + 1);
  return [...contagem.entries()]
    .map(([tipo, n]) => `${n} ${ROTULO_TIPO[tipo]}${n > 1 ? "s" : ""}`)
    .join(" e ");
}
