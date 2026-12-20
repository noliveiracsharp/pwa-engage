/** Endereço oficial do sistema: usado quando a tela está aberta em um endereço provisório (prévia ou local). */
export const DOMINIO_OFICIAL = "https://conectcon.app";

const PROVISORIO = /(^|\.)lovable\.app$|(^|\.)lovableproject\.com$|^localhost$|^127\.0\.0\.1$|id-preview--/i;

/** Prévia do editor, endereço lovable ou máquina local: nunca deve sair em um link enviado a alguém. */
export function enderecoProvisorio(host: string): boolean {
  return PROVISORIO.test(host.trim().toLowerCase());
}

/**
 * Origem dos links públicos: mantém o endereço em uso (produção, homologação ou endereço próprio da empresa)
 * e só troca pelo oficial quando o endereço atual é provisório ou inválido.
 */
export function origemPublica(origem?: string): string {
  const o = origem ?? (typeof window !== "undefined" ? window.location.origin : "");
  try {
    const u = new URL(o);
    if (u.protocol === "https:" && !enderecoProvisorio(u.hostname)) return u.origin;
  } catch { /* endereço ausente ou inválido */ }
  return DOMINIO_OFICIAL;
}

export type Ambiente = "Produção" | "Homologação" | "Prévia";

export function ambienteDoHost(host: string): Ambiente {
  const h = host.trim().toLowerCase();
  if (!h || enderecoProvisorio(h)) return "Prévia";
  return h.startsWith("homolog.") ? "Homologação" : "Produção";
}
