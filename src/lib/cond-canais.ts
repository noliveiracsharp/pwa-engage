/**
 * Canais de envio do condomínio (e-mail e WhatsApp) e link de acesso do morador.
 * Regras puras da tela; a ordem de envio é definida no banco (conectcon-condominios-canais-envio.sql)
 * e usada também pelo motor de envios, para que a tela mostre exatamente quem envia.
 */
export type PapelElo = "condominio" | "administradora" | "empresa";
export type EloCanal = { id: string; papel: PapelElo; nome: string | null; tem_email: boolean; tem_whatsapp: boolean };
export type TipoCanal = "email" | "whatsapp";
export type CanalEmUso = { situacao: "proprio" | "herdado" | "nenhum"; elo: EloCanal | null };

export const ROTULO_PAPEL: Record<PapelElo, string> = { condominio: "Condomínio", administradora: "Administradora", empresa: "Empresa responsável" };

/** Quem envia: o primeiro da ordem (condomínio → administradora → empresa acima) com o canal pronto. */
export function canalEmUso(cadeia: EloCanal[], tipo: TipoCanal): CanalEmUso {
  const elo = cadeia.find((e) => (tipo === "email" ? e.tem_email : e.tem_whatsapp)) ?? null;
  return { situacao: !elo ? "nenhum" : elo.papel === "condominio" ? "proprio" : "herdado", elo };
}

/** Frase da situação mostrada na tela. */
export function resumoCanal(uso: CanalEmUso, tipo: TipoCanal): string {
  const o = tipo === "email" ? "e-mail" : "WhatsApp";
  if (uso.situacao === "proprio") return `O condomínio envia pelo próprio ${o}.`;
  if (uso.situacao === "herdado" && uso.elo) return `Em branco no condomínio: os envios saem pelo ${o} de ${uso.elo.nome || ROTULO_PAPEL[uso.elo.papel]} (${ROTULO_PAPEL[uso.elo.papel].toLowerCase()}).`;
  return `Nenhum ${o} disponível: nem o condomínio nem as empresas acima têm ${o} configurado.`;
}

/** Mesmo critério do motor: DDD + número (10 ou 11 dígitos) ou número com código do país. */
export function celularValido(v: unknown): boolean {
  const d = String(v ?? "").replace(/\D/g, "");
  return d.length === 10 || d.length === 11 || (d.length >= 12 && d.length <= 15);
}

/** O link de acesso vai por WhatsApp; só sem celular cadastrado é que segue por e-mail. */
export const canalDoLink = (p: { celular?: string | null }): TipoCanal => (celularValido(p.celular) ? "whatsapp" : "email");

export type RespostaLink = { erro: string | null; semWhatsapp: boolean };

/** Lê a resposta do motor de envios, inclusive quando ele devolve erro com explicação. */
type CorpoLink = { erro?: string; sem_whatsapp?: boolean } | null;
async function corpoDoErro(error: unknown): Promise<CorpoLink> {
  try {
    const ctx = (error as { context?: { json?: () => Promise<unknown> } }).context;
    return ctx?.json ? ((await ctx.json()) as CorpoLink) : null;
  } catch { return null; }
}

export async function respostaLinkAcesso(error: unknown, data: unknown): Promise<RespostaLink> {
  const corpo = error ? await corpoDoErro(error) : ((data ?? null) as CorpoLink);
  if (error && !corpo?.erro) return { erro: "O serviço de envios não respondeu. Tente de novo em instantes.", semWhatsapp: false };
  const erro = corpo?.erro ?? null;
  if (erro && /ação desconhecida/i.test(erro)) return { erro: 'Publique a versão 23 da função "cobranca-regua" para enviar o link de acesso.', semWhatsapp: false };
  return { erro, semWhatsapp: corpo?.sem_whatsapp === true };
}
