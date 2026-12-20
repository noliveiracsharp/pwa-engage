import { supabase } from "@/integrations/supabase/client";

export type MarcaPublica = {
  nome?: string | null; titulo?: string | null; logo?: string | null; logo_escuro?: string | null;
  favicon?: string | null; login_imagem?: string | null; cor_primaria_claro?: string | null; cor_primaria_escuro?: string | null;
};

const CHAVE = "atendeai-slug";
/** Domínios que aceitam o endereço da empresa como subdomínio (o anterior segue valendo para links já enviados). */
const DOMINIOS_BASE = ["conectcon.app", "atendeai.co"];
/** Caminhos do sistema que nunca podem ser usados como endereço de empresa. */
export const SLUGS_RESERVADOS = new Set([
  "agendar", "interfone", "homolog",
  "login", "dashboard", "api", "portal", "fornecedor", "checkout", "reset-password", "widget", "chamada",
  "proposta", "minuta", "cotacao", "rescisao", "compartilhado", "sitemap", "www", "app", "admin", "orcamentos",
  "financeiro", "relatorios", "projetos", "atendimentos", "empresas", "usuarios", "pessoas", "itens",
]);

export function normalizarSlug(v: string) {
  return v.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);
}

/** Slug do subdomínio (empresa.conectcon.app), se houver; homolog.conectcon.app é o ambiente, não uma empresa. */
export function slugDoHost(host: string): string | null {
  const h = host.toLowerCase();
  const base = DOMINIOS_BASE.find((d) => h.endsWith(`.${d}`));
  if (!base) return null;
  const sub = h.slice(0, -(base.length + 1));
  if (!sub || sub.includes(".") || SLUGS_RESERVADOS.has(sub)) return null;
  return sub;
}

export function lembrarSlug(slug: string | null) {
  try { if (slug) localStorage.setItem(CHAVE, slug); else localStorage.removeItem(CHAVE); } catch { /* ignore */ }
}
export function slugLembrado() {
  try { return localStorage.getItem(CHAVE); } catch { return null; }
}

/** Endereço de login que preserva a empresa (white label) lembrada. */
export function urlLogin(extra = "") {
  const s = slugLembrado();
  const qs = [s ? `e=${encodeURIComponent(s)}` : "", extra].filter(Boolean).join("&");
  return qs ? `/login?${qs}` : "/login";
}

/** Pinta a barra de título do app instalado com a cor da marca. */
export function aplicarCorJanela(cor?: string | null) {
  if (!cor || !HEX.test(cor)) return;
  document.querySelectorAll<HTMLMetaElement>("meta[name='theme-color']").forEach((m) => { m.content = cor; });
}

export async function buscarMarca(slug: string): Promise<MarcaPublica | null> {
  const { data, error } = await (supabase.rpc as any)("empresa_marca_publica", { p_slug: slug });
  if (error) return null;
  const row = Array.isArray(data) ? data[0] : data;
  return row ?? null;
}

const HEX = /^#([0-9a-f]{6})$/i;
function fg(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  return lum > 0.6 ? "oklch(0.15 0.03 255)" : "oklch(0.99 0.005 247)";
}
function bloco(sel: string, cor?: string | null) {
  if (!cor || !HEX.test(cor)) return "";
  const f = fg(cor);
  return `${sel}{--primary:${cor};--primary-foreground:${f};--ring:${cor};}`;
}

/** Aplica cores, favicon e título da marca na página atual. */
export function aplicarMarca(m: MarcaPublica) {
  const css = bloco(":root", m.cor_primaria_claro) + bloco(".dark", m.cor_primaria_escuro || m.cor_primaria_claro);
  let el = document.getElementById("white-label-publico") as HTMLStyleElement | null;
  if (css) {
    if (!el) { el = document.createElement("style"); el.id = "white-label-publico"; document.head.appendChild(el); }
    el.textContent = css;
  }
  aplicarCorJanela(m.cor_primaria_claro);
  const icon = m.favicon || m.logo;
  if (icon) {
    const links = document.querySelectorAll<HTMLLinkElement>("link[rel~='icon']");
    if (links.length) links.forEach((l) => { l.href = icon; });
    else { const l = document.createElement("link"); l.rel = "icon"; l.href = icon; document.head.appendChild(l); }
  }
  const t = m.titulo || m.nome;
  if (t) document.title = `Entrar — ${t}`;
  const s = slugLembrado();
  if (s) aplicarManifesto(s, icon || undefined);
}

/** Troca o manifesto do app instalável e o ícone da tela inicial pelos da empresa. */
export function aplicarManifesto(slug: string, icone?: string) {
  const href = `/api/public/manifest?s=${encodeURIComponent(slug)}`;
  let link = document.querySelector<HTMLLinkElement>("link[rel='manifest']");
  if (!link) { link = document.createElement("link"); link.rel = "manifest"; document.head.appendChild(link); }
  if (link.getAttribute("href") !== href) link.setAttribute("href", href);
  if (icone) {
    document.querySelectorAll<HTMLLinkElement>("link[rel='apple-touch-icon']").forEach((l) => { l.href = `/api/public/icone?s=${encodeURIComponent(slug)}`; });
  }
}

/** Mantém o nome da empresa no título da aba, trocando "ConectCon HUB" a cada navegação. */
export function observarTitulo(titulo: string) {
  const ajustar = () => {
    const atual = document.title;
    if (atual.includes("ConectCon HUB")) {
      const novo = atual.replace(/ConectCon HUB/g, titulo);
      if (novo !== atual) document.title = novo;
    } else if (!atual) document.title = titulo;
  };
  ajustar();
  const obs = new MutationObserver(ajustar);
  obs.observe(document.head, { subtree: true, childList: true, characterData: true });
  return () => obs.disconnect();
}
