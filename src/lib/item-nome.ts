/** Nome completo do item para cotações e Ofertas: "Descrição Marca Modelo" (sem repetir partes vazias). */
export function nomeItemCompleto(item: Record<string, unknown> | null | undefined, marca?: string | null): string {
  if (!item) return "";
  const partes = [item["descricao"], marca, item["modelo"]].map((x) => String(x ?? "").trim()).filter(Boolean);
  const out: string[] = [];
  for (const p of partes) if (!out.some((o) => o.toLowerCase() === p.toLowerCase())) out.push(p);
  return out.join(" ");
}

/** O detalhe complementa a identificação; jamais substitui descrição, marca ou modelo. */
export function descricaoItemCompleta(item: Record<string, unknown> | null | undefined, marca?: string | null, detalhe?: string | null): string {
  const nome = nomeItemCompleto(item, marca);
  const extra = String(detalhe ?? "").trim();
  if (!nome) return extra;
  if (!extra || [nome, String(item?.["descricao"] ?? "").trim()].some(p => p.toLocaleLowerCase("pt-BR") === extra.toLocaleLowerCase("pt-BR"))) return nome;
  return `${nome} — ${extra}`;
}
