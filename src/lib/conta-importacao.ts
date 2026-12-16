/** Leitura local (sem IA) de boletos, contas de consumo (PDF) e NF-e (XML) para Contas a Pagar. */

export type ParcelaLida = { vencimento: string; valor: number };
export type ContaLida = {
  origem: "boleto" | "consumo" | "nfe" | "pdf";
  cnpj: string | null;
  fornecedor: string | null;
  numero: string | null;
  emissao: string | null;
  linhaDigitavel: string | null;
  total: number | null;
  parcelas: ParcelaLida[];
};

const so = (s: string) => s.replace(/\D/g, "");
const brl = (s: string) => Number(s.replace(/\./g, "").replace(",", "."));
const iso = (d: Date) => d.toISOString().slice(0, 10);
const br2iso = (s: string) => { const m = s.match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };

/** Vencimento pelo fator do boleto. Desde 22/02/2025 o fator recomeçou em 1000: entre o ciclo antigo e o novo, vale a data mais próxima de hoje. */
export function vencimentoDoFator(fator: number, ref: Date = new Date()): string | null {
  if (!fator) return null;
  const antigo = Date.UTC(1997, 9, 7) + fator * 86400000;
  if (fator < 1000) return iso(new Date(antigo));
  const novo = Date.UTC(2025, 1, 22) + (fator - 1000) * 86400000;
  return iso(new Date(Math.abs(novo - ref.getTime()) <= Math.abs(antigo - ref.getTime()) ? novo : antigo));
}

// ---- Boleto digitado ou colado em Contas a Pagar: confere os dígitos antes de aceitar ----
const mod10 = (d: string): number => {
  let soma = 0, peso = 2;
  for (let i = d.length - 1; i >= 0; i--) { const x = Number(d[i]) * peso; soma += x > 9 ? x - 9 : x; peso = peso === 2 ? 1 : 2; }
  return (10 - (soma % 10)) % 10;
};
const somaMod11 = (d: string): number => {
  let soma = 0, peso = 2;
  for (let i = d.length - 1; i >= 0; i--) { soma += Number(d[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
  return soma % 11;
};
/** Dígito geral do código de barras de boleto bancário. */
const dvBoleto = (d43: string): number => { const dv = 11 - somaMod11(d43); return dv === 0 || dv >= 10 ? 1 : dv; };
/** Dígito das contas de consumo e tributos: módulo 10 (identificador 6 ou 7) ou módulo 11 (8 ou 9). */
const dvArrecadacao = (d: string, id: string): number => {
  if (id === "6" || id === "7") return mod10(d);
  const r = somaMod11(d); return r < 2 ? 0 : 11 - r;
};

export type BoletoLido = {
  tipo: "boleto" | "arrecadacao";
  /** Linha digitável só com dígitos: 47 (boleto) ou 48 (conta de consumo/tributo). */
  linha: string;
  codigoBarras: string;
  valor: number | null;
  vencimento: string | null;
};
export const ERRO_BOLETO = "Confira a linha digitável: ela está incompleta ou com algum dígito errado.";

/** Lê a linha digitável (47 ou 48 dígitos) ou o código de barras (44) de um boleto e confere os dígitos verificadores.
 *  Devolve null para texto vazio e { erro } quando o número não fecha. */
export function lerBoleto(texto: string, ref: Date = new Date()): { boleto: BoletoLido } | { erro: string } | null {
  const d = so(texto ?? "");
  if (!d) return null;
  const erro = { erro: ERRO_BOLETO };
  if (d.length !== 44 && d.length !== 47 && d.length !== 48) return erro;
  const arrecadacao = d[0] === "8" && d.length !== 47;
  if (arrecadacao) {
    const id = d[2] ?? "";
    if (!"6789".includes(id)) return erro;
    const barras = d.length === 44 ? d : [0, 12, 24, 36].map((i) => d.slice(i, i + 11)).join("");
    const blocos = [0, 11, 22, 33].map((i) => barras.slice(i, i + 11));
    const linha = blocos.map((b) => b + dvArrecadacao(b, id)).join("");
    if (d.length === 48 && linha !== d) return erro;
    if (Number(barras[3]) !== dvArrecadacao(barras.slice(0, 3) + barras.slice(4), id)) return erro;
    const valor = id === "6" || id === "8" ? Number(barras.slice(4, 15)) / 100 : 0;
    return { boleto: { tipo: "arrecadacao", linha, codigoBarras: barras, valor: valor || null, vencimento: null } };
  }
  if (d.length === 48) return erro;
  const barras = d.length === 44 ? d : d.slice(0, 4) + d.slice(32, 47) + d.slice(4, 9) + d.slice(10, 20) + d.slice(21, 31);
  const c1 = barras.slice(0, 4) + barras.slice(19, 24), c2 = barras.slice(24, 34), c3 = barras.slice(34, 44);
  const linha = c1 + mod10(c1) + c2 + mod10(c2) + c3 + mod10(c3) + barras.slice(4, 19);
  if (d.length === 47 && linha !== d) return erro;
  if (Number(barras[4]) !== dvBoleto(barras.slice(0, 4) + barras.slice(5))) return erro;
  const valor = Number(barras.slice(9, 19)) / 100;
  return { boleto: { tipo: "boleto", linha, codigoBarras: barras, valor: valor || null, vencimento: vencimentoDoFator(Number(barras.slice(5, 9)), ref) } };
}

/** Linha digitável separada em blocos, como aparece no boleto. */
export function formatarLinhaDigitavel(linha: unknown): string {
  const d = so(String(linha ?? ""));
  if (d.length === 47) return `${d.slice(0, 5)}.${d.slice(5, 10)} ${d.slice(10, 15)}.${d.slice(15, 21)} ${d.slice(21, 26)}.${d.slice(26, 32)} ${d[32]} ${d.slice(33)}`;
  if (d.length === 48) return [0, 12, 24, 36].map((i) => d.slice(i, i + 12)).join(" ");
  return d;
}

/** Decodifica linha digitável de boleto bancário (47) ou de arrecadação/consumo (48). */
export function lerLinhaDigitavel(linha: string): { tipo: "boleto" | "consumo"; linha: string; valor: number | null; vencimento: string | null } | null {
  const d = so(linha);
  if (d.length === 47) {
    const fator = Number(d.slice(33, 37));
    const valor = Number(d.slice(37, 47)) / 100;
    return { tipo: "boleto", linha: d, valor: valor || null, vencimento: vencimentoDoFator(fator) };
  }
  if (d.length === 48 && d[0] === "8") {
    const barras = [0, 12, 24, 36].map((i) => d.slice(i, i + 11)).join("");
    const valor = ["6", "7"].includes(d[2] ?? "") ? Number(barras.slice(4, 15)) / 100 : null;
    return { tipo: "consumo", linha: d, valor: valor || null, vencimento: null };
  }
  return null;
}

/** Procura uma linha digitável (com ou sem pontuação) dentro de um texto. Prefere o formato impresso no boleto e
 *  o número que fecha nos dígitos verificadores, para não se confundir com CNPJ ou outros números vizinhos. */
export function acharLinhaDigitavel(texto: string): string | null {
  const impressos = [
    ...(texto.match(/\d{5}\.?\d{5}\s+\d{5}\.?\d{6}\s+\d{5}\.?\d{6}\s+\d\s+\d{14}/g) ?? []),
    ...(texto.match(/8\d{10}[-\s]?\d\s+(?:\d{11}[-\s]?\d\s+){2}\d{11}[-\s]?\d/g) ?? []),
  ].map(so);
  const valido = impressos.find((d) => { const r = lerBoleto(d); return !!r && "boleto" in r; });
  if (valido) return valido;
  if (impressos[0]) return impressos[0];
  const cand = texto.match(/[\d][\d.\s-]{44,70}\d/g) ?? [];
  for (const c of cand) {
    const d = so(c);
    if (d.length === 47 || (d.length === 48 && d[0] === "8")) return d;
  }
  return null;
}

/** Lê o texto de um PDF de boleto ou conta. */
export function lerTextoConta(texto: string): ContaLida {
  const ld = acharLinhaDigitavel(texto);
  const dec = ld ? lerLinhaDigitavel(ld) : null;
  const venc = texto.match(/vencimento[^\d]{0,40}(\d{2}\/\d{2}\/\d{4})/i);
  const val = texto.match(/(?:valor (?:do documento|cobrado|a pagar)|total a pagar)[^\d]{0,30}([\d.]+,\d{2})/i);
  const cnpj = texto.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/);
  const vencimento = dec?.vencimento ?? (venc ? br2iso(venc[1] ?? "") : null);
  const valor = dec?.valor ?? (val ? brl(val[1] ?? "") : null);
  return {
    origem: dec?.tipo ?? "pdf", cnpj: cnpj ? so(cnpj[0]) : null, fornecedor: null, numero: null, emissao: null,
    linhaDigitavel: dec?.linha ?? null, total: valor,
    parcelas: vencimento && valor ? [{ vencimento, valor }] : [],
  };
}

const tag = (xml: string, t: string) => xml.match(new RegExp(`<${t}>([^<]*)</${t}>`))?.[1]?.trim() ?? null;

/** Lê o XML de uma NF-e: emitente, número, total e duplicatas (parcelas). */
export function lerXmlNfe(xml: string): ContaLida | null {
  if (!/<infNFe/i.test(xml)) return null;
  const emit = xml.match(/<emit>([\s\S]*?)<\/emit>/)?.[1] ?? "";
  const total = Number(tag(xml.match(/<ICMSTot>([\s\S]*?)<\/ICMSTot>/)?.[1] ?? "", "vNF") ?? 0) || null;
  const emissao = (tag(xml, "dhEmi") ?? tag(xml, "dEmi"))?.slice(0, 10) ?? null;
  const parcelas = [...xml.matchAll(/<dup>([\s\S]*?)<\/dup>/g)].map((m) => ({
    vencimento: tag(m[1] ?? "", "dVenc") ?? "", valor: Number(tag(m[1] ?? "", "vDup") ?? 0),
  })).filter((p) => p.vencimento && p.valor > 0);
  return {
    origem: "nfe", cnpj: tag(emit, "CNPJ") ?? tag(emit, "CPF"), fornecedor: tag(emit, "xNome"),
    numero: tag(xml, "nNF"), emissao, linhaDigitavel: null, total,
    parcelas: parcelas.length ? parcelas : total && emissao ? [{ vencimento: emissao, valor: total }] : [],
  };
}
