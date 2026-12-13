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

export type NotaVenda = { tipo: "nfe" | "nfse"; valor: number; parceiro_id: string; orcamento_id: string };

/** Nota integral de venda parcelada: todas as parcelas pontuais do mesmo pagador recebem o valor integral
 *  de cada nota; a 1ª parcela (menor vencimento) fica com a nota e as demais passam a "Não emitir nota fiscal". */
export function planoFiscalParcelas(titulos: Row[], notas: NotaVenda[]): { id: string; campos: { nfe_valor: number | null; nfse_valor: number | null; nao_emitir_nf: boolean } }[] {
  const out: { id: string; campos: { nfe_valor: number | null; nfse_valor: number | null; nao_emitir_nf: boolean } }[] = [];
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
    [...lista].sort((a, b) => String(a["vencimento"] ?? "").localeCompare(String(b["vencimento"] ?? "")))
      .forEach((t, i) => out.push({ id: String(t["id"]), campos: { nfe_valor, nfse_valor, nao_emitir_nf: i > 0 } }));
  }
  return out;
}
