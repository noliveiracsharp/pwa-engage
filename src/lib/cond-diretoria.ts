import type { Row } from "./row";
const s = (x: unknown) => x == null ? "" : String(x);
/** Coalesce the mandate with the resident link without hiding other syndics or units. */
export function unificarDiretoria(linhas: Row[]): Row[] {
  const out = new Map<string, Row>();
  for (const r of [...linhas].sort((a,b) => Number(a["origem"] === "sindicatura") - Number(b["origem"] === "sindicatura"))) {
    const key = r["usuario_id"] ? `${s(r["usuario_id"])}:${s(r["cond_unidade_id"])}:${s(r["funcao"]) || s(r["cargo"])}` : s(r["id"]);
    const anterior = out.get(key);
    if (!anterior) out.set(key, r);
    else out.set(key, { ...anterior, mandato_vigente: r["origem"] === "sindicatura" ? r["status"] !== false : anterior["mandato_vigente"], email: anterior["email"] || r["email"], celular: anterior["celular"] || r["celular"], mandato: r["origem"] === "sindicatura" || anterior["mandato"] === true });
  }
  return [...out.values()].sort((a,b) => s(a["nome"]).localeCompare(s(b["nome"]), "pt-BR"));
}
