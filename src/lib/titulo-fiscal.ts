import { num, round2 } from "@/lib/orcamentos";
import type { Row } from "@/lib/row";

/** Campos fiscais (NF-e de produtos / NFS-e de serviços) de um lançamento a receber. */
export type FiscalForm = { nfe_numero: string; nfe_serie: string; nfe_valor: string; nfse_numero: string; nfse_rps: string; nfse_valor: string };

const CHAVES = ["nfe_numero", "nfe_serie", "nfe_valor", "nfse_numero", "nfse_rps", "nfse_valor"] as const;

/** Só envia as colunas fiscais quando há algo preenchido (ou já havia), para não quebrar bancos sem o script. */
export function camposFiscais(v: FiscalForm, registro?: Row | null): Record<string, string | number | null> {
  const tinha = !!registro && CHAVES.some((k) => registro[k] != null && registro[k] !== "");
  const preenchido = CHAVES.some((k) => v[k].trim() !== "");
  if (!tinha && !preenchido) return {};
  const t = (s: string) => s.trim() || null;
  const n = (s: string) => (s.trim() ? round2(num(s)) : null);
  return { nfe_numero: t(v.nfe_numero), nfe_serie: t(v.nfe_serie), nfe_valor: n(v.nfe_valor),
    nfse_numero: t(v.nfse_numero), nfse_rps: t(v.nfse_rps), nfse_valor: n(v.nfse_valor) };
}

/** Selos exibidos na listagem, no padrão "NFS-e: 389 / RPS: 374". */
export function rotulosFiscais(t: Row): string[] {
  const out: string[] = [];
  if (t["nfe_numero"]) out.push(`NF-e: ${String(t["nfe_numero"])}${t["nfe_serie"] ? `-${String(t["nfe_serie"])}` : ""}`);
  if (t["nfse_numero"] || t["nfse_rps"]) out.push([t["nfse_numero"] ? `NFS-e: ${String(t["nfse_numero"])}` : "", t["nfse_rps"] ? `RPS: ${String(t["nfse_rps"])}` : ""].filter(Boolean).join(" / "));
  return out;
}

/** The fiscal RPC includes Offer notes with the exact title IDs they represent. */
export function notasDoTitulo(notas: Row[], titulo: Row): Row[] {
  return notas.filter((n) => n["titulo_id"] === titulo["id"] ||
    (Array.isArray(n["titulo_ids"]) && n["titulo_ids"].includes(titulo["id"])));
}

/** Known lifecycle data takes precedence over numbers copied into a receivable. */
export function rotulosFiscaisAtuais(titulo: Row, notas: Row[]): string[] {
  const conhecidas = new Set(notas.map((n) => n["tipo"]));
  const legado = { ...titulo };
  if (conhecidas.has("nfe")) legado["nfe_numero"] = null;
  if (conhecidas.has("nfse")) { legado["nfse_numero"] = null; legado["nfse_rps"] = null; }
  return [...notas.map((n) => `${n["tipo"] === "nfe" ? "NF-e" : "NFS-e"}: ${String(n["numero"] ?? "—")}${n["status"] === "cancelada" ? " • Cancelada" : ""}`), ...rotulosFiscais(legado)];
}

/** Título que o usuário marcou como "Não emitir nota fiscal". */
export const semNotaFiscal = (t: Row): boolean => t["nao_emitir_nf"] === true;

/** Já tem nota registrada (sistema antigo ou nota emitida/rascunho na régua). */
export const temNotaRegistrada = (t: Row): boolean =>
  !!(t["nfe_numero"] || t["nfse_numero"] || t["nota_numero"] || t["nota_ref"]);

/** Separa a seleção do lote: só vão para emissão os títulos sem flag e sem nota registrada. */
export function elegiveisNota(titulos: Row[]): { elegiveis: Row[]; semNf: number; jaEmitidas: number } {
  let semNf = 0; let jaEmitidas = 0; const elegiveis: Row[] = [];
  for (const t of titulos) {
    if (semNotaFiscal(t)) semNf++;
    else if (temNotaRegistrada(t)) jaEmitidas++;
    else elegiveis.push(t);
  }
  return { elegiveis, semNf, jaEmitidas };
}

/** Parcelas pontuais (implantação/produtos/serviços avulsos) de uma Oferta: a nota sai integral pela Oferta,
 *  então elas passam a "Não emitir nota fiscal". Mensalidades continuam com nota por competência. */
export function parcelasPontuaisOferta(titulos: Row[]): string[] {
  return titulos
    .filter((t) => t["tipo"] === "receber" && t["status"] !== "cancelado" && t["categoria"] !== "Mensalidade de contrato" && !semNotaFiscal(t))
    .map((t) => String(t["id"] ?? ""))
    .filter(Boolean);
}

export type NotaVenda = { tipo: "nfe" | "nfse"; valor: number; parceiro_id: string; orcamento_id: string; numero?: string | null; serie?: string | null };
export type NumerosVenda = { nfe_numero: string | null; nfe_serie: string | null; nfse_numero: string | null };

/** Nota integral de venda parcelada: todas as parcelas pontuais do mesmo pagador recebem o valor integral
 *  de cada nota; a 1ª parcela (menor vencimento) fica com a nota e as demais passam a "Não emitir nota fiscal". */
export function planoFiscalParcelas(titulos: Row[], notas: NotaVenda[]): { id: string; campos: { nfe_valor: number | null; nfse_valor: number | null; nao_emitir_nf: boolean }; numeros: NumerosVenda }[] {
  const out: { id: string; campos: { nfe_valor: number | null; nfse_valor: number | null; nao_emitir_nf: boolean }; numeros: NumerosVenda }[] = [];
  const grupos = new Map<string, Row[]>();
  for (const t of titulos) {
    if (t["tipo"] !== "receber" || t["status"] === "cancelado" || t["categoria"] === "Mensalidade de contrato") continue;
    const k = `${String(t["origem_id"] ?? "")}:${String(t["parceiro_id"] ?? "")}`;
    grupos.set(k, [...(grupos.get(k) ?? []), t]);
  }
  for (const [k, lista] of grupos) {
    const oferta = k.split(":")[0] ?? "";
    let doGrupo = notas.filter((n) => `${n.orcamento_id}:${n.parceiro_id}` === k);
    // Mesmo cliente cadastrado com nome diferente: uma venda com um único pagador casa pela Oferta.
    if (!doGrupo.length) {
      const daOferta = notas.filter((n) => n.orcamento_id === oferta);
      const gruposOferta = [...grupos.keys()].filter((g) => g.split(":")[0] === oferta);
      if (gruposOferta.length === 1 && new Set(daOferta.map((n) => n.parceiro_id)).size === 1) doGrupo = daOferta;
    }
    if (!doGrupo.length) continue;
    const soma = (tipo: "nfe" | "nfse") => { const v = doGrupo.filter((n) => n.tipo === tipo); return v.length ? round2(v.reduce((s, n) => s + num(n.valor), 0)) : null; };
    const nfe_valor = soma("nfe"); const nfse_valor = soma("nfse");
    const junta = (tipo: "nfe" | "nfse", k: "numero" | "serie") => [...new Set(doGrupo.filter((n) => n.tipo === tipo).map((n) => String(n[k] ?? "").trim()).filter(Boolean))].join(", ") || null;
    const numeros: NumerosVenda = { nfe_numero: junta("nfe", "numero"), nfe_serie: junta("nfe", "serie"), nfse_numero: junta("nfse", "numero") };
    [...lista].sort((a, b) => String(a["vencimento"] ?? "").localeCompare(String(b["vencimento"] ?? "")) || String(a["id"] ?? "").localeCompare(String(b["id"] ?? "")))
      .forEach((t, i) => out.push({ id: String(t["id"]), campos: { nfe_valor, nfse_valor, nao_emitir_nf: i > 0 }, numeros }));
  }
  return out;
}

/** Notas autorizadas de venda (emitidas pela Oferta, sem parcela própria e fora da mensalidade). */
export function notasVendaAutorizadas(notas: Row[], ofertaId: string): NotaVenda[] {
  return notas
    .filter((n) => String(n["orcamento_id"] ?? "") === ofertaId && !n["titulo_id"] && n["status"] === "autorizada" && !n["competencia"]
      && (n["tipo"] === "nfe" || n["tipo"] === "nfse"))
    .map((n) => ({ tipo: n["tipo"] as "nfe" | "nfse", valor: num(n["valor"]), parceiro_id: String(n["parceiro_id"] ?? ""), orcamento_id: ofertaId,
      numero: n["numero"] == null ? null : String(n["numero"]), serie: n["serie"] == null ? null : String(n["serie"]) }));
}

/** Quadro "Documentos fiscais" de uma parcela de venda parcelada: número, série e valor integral das notas;
 *  só a 1ª parcela fica com a nota, as demais vêm com "Não emitir nota fiscal". */
export function fiscalDaParcelaVenda(id: string, parcelas: Row[], notas: NotaVenda[]) {
  const p = planoFiscalParcelas(parcelas, notas).find((x) => x.id === id);
  return p ? { ...p.numeros, ...p.campos } : null;
}
