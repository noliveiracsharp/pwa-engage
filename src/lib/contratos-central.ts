/** Central de contratos do cliente: regras puras de itens e PDF (testadas em contratos-central.test.ts). */
import type { Contratacao } from "./rescisao";

export type ItemContrato = { item_id: string | null; descricao: string; quantidade: number; valor: number; recorrente: boolean };
export type ArquivoContrato = { path: string; nome: string | null; enviado_em?: string | null };
export type ServicoCatalogo = { id: string; descricao: string; valor: number };
export type CentralContratos = {
  empresa_id: string;
  itens: Record<string, ItemContrato[]>;
  arquivos: Record<string, ArquivoContrato>;
  catalogo: ServicoCatalogo[];
};
export type LinhaLegado = { item_id: string; valor: string };

export const BUCKET_CONTRATOS = "contratos-clientes";
export const LIMITE_PDF = 20 * 1024 * 1024;
export const SCRIPT_CENTRAL = "conectcon-contratos-central.sql";

/** Chave de uma contratação: o id da Oferta ou "legado" para o contrato anterior ao sistema. */
export const chaveContrato = (c: Pick<Contratacao, "oferta_id">) => c.oferta_id || "legado";

const n = (v: unknown) => { const x = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(x) ? x : 0; };
const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

/** Mensalidade do contrato anterior ao sistema = soma dos serviços informados. */
export const somaLegado = (linhas: LinhaLegado[]) => round2(linhas.reduce((s, l) => s + Math.max(0, n(l.valor)), 0));

/** Primeira pendência das linhas do contrato anterior ao sistema (mesmas regras de fn_contrato_legado_salvar). */
export function erroLegado(linhas: LinhaLegado[], inicio: string): string | null {
  if (!inicio) return "Informe a data de início do contrato.";
  if (!linhas.length) return "Informe ao menos um serviço recorrente do contrato.";
  if (linhas.some((l) => !l.item_id)) return "Escolha o serviço de cada linha.";
  if (linhas.some((l) => n(l.valor) <= 0)) return "Informe o valor mensal de cada serviço.";
  if (new Set(linhas.map((l) => l.item_id)).size !== linhas.length) return "O mesmo serviço aparece mais de uma vez no contrato.";
  return null;
}

/** Resumo dos serviços para a tabela: recorrentes primeiro, com "+N" quando não cabem. */
export function resumoItens(itens: ItemContrato[] | undefined, max = 3): string {
  if (!itens?.length) return "";
  const nomes = [...itens].sort((a, b) => Number(b.recorrente) - Number(a.recorrente)).map((i) => i.descricao);
  return nomes.length > max ? `${nomes.slice(0, max).join(" + ")} +${nomes.length - max}` : nomes.join(" + ");
}

export type SituacaoContrato = "ativo" | "analise" | "rescindido" | "pontual";
export function situacaoContrato(c: Contratacao): SituacaoContrato {
  if (c.rescindido) return "rescindido";
  if (c.em_analise) return "analise";
  return c.apto ? "ativo" : "pontual";
}
export const ROTULO_SITUACAO: Record<SituacaoContrato, string> = {
  ativo: "Ativo", analise: "Rescisão em análise", rescindido: "Rescindido", pontual: "Venda concluída",
};

/** Recusa o que a pasta de contratos não aceita, antes de enviar. */
export function erroPdf(arquivo: { name: string; type: string; size: number }): string | null {
  if (arquivo.type !== "application/pdf" && !/\.pdf$/i.test(arquivo.name)) return "Envie o contrato em PDF.";
  if (arquivo.size <= 0) return "O arquivo está vazio.";
  if (arquivo.size > LIMITE_PDF) return "O PDF passa de 20 MB. Reduza o arquivo e envie de novo.";
  return null;
}

/** Caminho na pasta privada: <empresa>/<cliente>/<chave>-<id>.pdf (o banco confere empresa e cliente). */
export const caminhoPdf = (empresaId: string, clienteId: string, chave: string, id: string) =>
  `${empresaId}/${clienteId}/${chave}-${id}.pdf`;
