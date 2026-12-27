/** Pesquisa de satisfação (CSAT) enviada ao encerrar o atendimento pelo WhatsApp. */

export const CSAT_OPCOES = [
  "1 ⭐ Ruim",
  "2 ⭐⭐ Regular",
  "3 ⭐⭐⭐ Bom",
  "4 ⭐⭐⭐⭐ Muito bom",
  "5 ⭐⭐⭐⭐⭐ Excelente",
];

/** A lista devolve o id da linha; em ordem crescente, linha N = nota N (também vale para o texto numerado de reserva). */
export const notaDaLinha = (id: string): number | null => {
  const i = Number(id);
  return Number.isInteger(i) && i >= 0 && i <= CSAT_OPCOES.length ? i : null;
};

/**
 * Resposta que só pode ser da pesquisa: traz estrelas (toque na lista "Avaliar" ou texto com ⭐).
 * Número solto ("1") não entra aqui, pois pode ser a opção de um menu do robô.
 */
export const ehRespostaDaPesquisa = (texto: string, tituloLista?: string | null): boolean =>
  /⭐|★/.test(`${texto ?? ""} ${tituloLista ?? ""}`);

export const CSAT_AGRADECIMENTO_PADRAO =
  "Muito obrigado pela sua avaliação! Registramos sua nota com sucesso. Se precisar de um novo atendimento, estamos à sua disposição. 👋";

/**
 * Reconhece uma nota de 0 a 5 em respostas curtas: "5", "nota 4", "5 estrelas", "⭐⭐⭐", "5 ⭐⭐⭐⭐⭐ Excelente".
 * Mensagens longas ou sem nota clara retornam null (seguem como conversa nova).
 */
export function detectarNota(texto: string): number | null {
  const t = (texto ?? "").trim();
  if (!t || t.length > 40) return null;
  const linha = CSAT_OPCOES.findIndex((o) => o.toLowerCase() === t.toLowerCase());
  if (linha >= 0) return linha + 1;
  const nums = t.match(/\d+/g) ?? [];
  if (nums.length === 1) {
    const n = Number(nums[0]);
    const resto = t.replace(/\d+/g, "").replace(/[⭐★✨!.,:\-\s]/g, "").toLowerCase();
    const palavras = /^(nota|estrelas?|excelente|otimo|ótimo|muitobom|bom|regular|ruim|pessimo|péssimo)*$/;
    if (n >= 0 && n <= 5 && palavras.test(resto)) return n;
    return null;
  }
  if (nums.length === 0) {
    const estrelas = (t.match(/⭐|★/g) ?? []).length;
    const resto = t.replace(/⭐|★|\s|\uFE0F/g, "");
    if (estrelas >= 1 && estrelas <= 5 && !resto) return estrelas;
  }
  return null;
}

/** Resposta curta de cortesia ("obrigado", "igualmente", "tchau") que não deve abrir novo atendimento logo após o encerramento. */
export function ehCortesia(texto: string): boolean {
  const t = (texto ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.length > 60) return false;
  const ok = /^(e )?(muito )?(obrigad[oa]s?|obg|brigad[oa]|vlw|valeu|igualmente|tchau|ate (mais|logo|breve)|bom dia|boa tarde|boa noite|ok|okay|blz|beleza|show|top|otimo|perfeito|certo|combinado|de nada|disponha|abracos?|abs|amem|tmj|tamo junto|vc tambem|voce tambem|pra voce tambem|para voce tambem|(e )?igualmente|sim|ta bom|ta|ok obrigad[oa])( (e|pra|para|voce|vc|tambem|igualmente|muito|obrigad[oa]|tchau|bom dia|boa tarde|boa noite|ate mais|valeu|abracos?|ok|ta bom|um|uma|otimo|dia|tarde|noite|semana|bom|boa|ate|mais))*$/;
  return ok.test(t) || t === "";
}

export type AvaliacaoPortal = { id: string; protocolo: string | null; nota: number | null; encerrado_em: string | null };

/** Protocolos que o Portal convida a avaliar: encerrados sem nota nos últimos `dias` (mais recentes primeiro). */
export function avaliacoesPendentes(lista: AvaliacaoPortal[], agora: Date, dias = 30): AvaliacaoPortal[] {
  const limite = agora.getTime() - dias * 86_400_000;
  const quando = (a: AvaliacaoPortal) => (a.encerrado_em ? new Date(a.encerrado_em).getTime() : NaN);
  return lista
    .filter((a) => a.nota === null && quando(a) >= limite)
    .sort((a, b) => quando(b) - quando(a));
}
