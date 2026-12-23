import { z } from "zod";
export const CAMPOS_IA = ["ncm", "cest", "origem", "cfop_padrao", "csosn_cst", "lc116"] as const;
export type CampoIA = (typeof CAMPOS_IA)[number];
export const ROTULOS_IA: Record<CampoIA, string> = {
  ncm: "NCM",
  cest: "CEST",
  origem: "Origem",
  cfop_padrao: "CFOP",
  csosn_cst: "CSOSN / CST",
  lc116: "LC 116",
};
export type DadosIA = Partial<Record<CampoIA, string>>;
export const itemIaSchema = z.object({
  descricao: z.string().trim().min(2).max(500),
  modelo: z.string().max(300),
  marca: z.string().max(200),
  categoria: z.string().max(200),
  tipo: z.string().max(80),
  especificacao: z.string().max(3000),
});
export const contextoFiscalSchema = z.object({
  regime: z.enum(["nao_informado", "simples", "normal"]),
  operacao: z.enum([
    "nao_informada",
    "revenda_interna",
    "revenda_interestadual",
    "producao_interna",
    "producao_interestadual",
  ]),
});
export const sugestaoIaSchema = z.object({
  ncm: z.string().max(20),
  cest: z.string().max(20),
  origem: z.string().max(10),
  cfop_padrao: z.string().max(10),
  csosn_cst: z.string().max(10),
  lc116: z.string().max(10),
  justificativa: z.string().max(2000),
});
export type SugestaoIA = { campos: DadosIA; justificativa: string; avisoNcm: string };
const CSOSN = new Set(["101", "102", "103", "201", "202", "203", "300", "400", "500", "900"]);
const CST = new Set([
  "00",
  "02",
  "10",
  "15",
  "20",
  "30",
  "40",
  "41",
  "50",
  "51",
  "53",
  "60",
  "61",
  "70",
  "90",
]);
/** Só códigos estruturalmente válidos; nenhuma origem ou tributação presumida. */
export function normalizarSugestao(
  s: z.infer<typeof sugestaoIaSchema>,
  tipo: string,
  contexto: z.infer<typeof contextoFiscalSchema>,
): DadosIA {
  const out: DadosIA = {};
  if (tipo.startsWith("Serviço")) {
    if (/^\d{1,2}\.\d{2}$/.test(s.lc116)) out.lc116 = s.lc116;
    return out;
  }
  for (const [k, tamanho] of [
    ["ncm", 8],
    ["cest", 7],
  ] as const) {
    const codigo = s[k].replace(/[.\s-]/g, "");
    if (new RegExp(`^\\d{${tamanho}}$`).test(codigo)) out[k] = codigo;
  }
  if (contexto.operacao !== "nao_informada" && /^[56]\d{3}$/.test(s.cfop_padrao)) {
    const prefixo = contexto.operacao.endsWith("interestadual") ? "6" : "5";
    if (s.cfop_padrao.startsWith(prefixo)) out.cfop_padrao = s.cfop_padrao;
  }
  if (contexto.regime === "simples" && CSOSN.has(s.csosn_cst)) out.csosn_cst = s.csosn_cst;
  if (contexto.regime === "normal" && CST.has(s.csosn_cst)) out.csosn_cst = s.csosn_cst;
  // Origem depende do histórico de aquisição, não da descrição ou marca.
  return out;
}
export function mudancasFiscais(
  atual: Record<string, unknown>,
  sugestao: DadosIA,
  preservar = true,
): DadosIA {
  const out: DadosIA = {};
  for (const k of CAMPOS_IA) {
    const v = sugestao[k]?.trim();
    if (v && (!preservar || !String(atual[k] ?? "").trim()) && String(atual[k] ?? "") !== v)
      out[k] = v;
  }
  return out;
}
