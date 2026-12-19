/** Regras puras do chat do site (widget): botões de resposta e links dentro das mensagens. */

export type OpcaoRapida = { numero: number; rotulo: string };

const LINHA_OPCAO = /^\s*(\d{1,2})[.)]\s+(\S.*)$/;
/** Acima disso os botões atrapalham mais do que ajudam; o visitante digita o número. */
export const MAX_OPCOES_RAPIDAS = 12;

/**
 * Opções numeradas no fim da mensagem ("1. Financeiro", "2. Suporte") viram botões.
 * Só vale uma sequência completa a partir do 1, para não transformar um texto comum em menu.
 */
export function opcoesRapidas(texto: string | null | undefined): OpcaoRapida[] {
  const linhas = String(texto ?? "").split(/\r?\n/);
  while (linhas.length && !linhas.at(-1)?.trim()) linhas.pop();
  const achadas: OpcaoRapida[] = [];
  for (let i = linhas.length - 1; i >= 0; i--) {
    const m = LINHA_OPCAO.exec(linhas[i] ?? "");
    if (!m) break;
    achadas.unshift({ numero: Number(m[1]), rotulo: (m[2] ?? "").trim() });
  }
  if (!achadas.length || achadas.length > MAX_OPCOES_RAPIDAS) return [];
  return achadas.every((o, i) => o.numero === i + 1) ? achadas : [];
}

/** Texto enviado ao tocar no botão: começa pelo número, que é o que o fluxo lê. */
export const respostaDaOpcao = (o: OpcaoRapida) => `${o.numero}. ${o.rotulo}`;

export type ParteMensagem = { tipo: "texto"; valor: string } | { tipo: "link"; valor: string };

/** Separa os endereços (http/https) do restante, deixando a pontuação final fora do link. */
export function partesMensagem(texto: string | null | undefined): ParteMensagem[] {
  const s = String(texto ?? "");
  const partes: ParteMensagem[] = [];
  let ultimo = 0;
  for (const m of s.matchAll(/https?:\/\/[^\s<>"']+/g)) {
    const url = m[0].replace(/[.,;:!?)\]]+$/, "");
    const ini = m.index ?? 0;
    if (ini > ultimo) partes.push({ tipo: "texto", valor: s.slice(ultimo, ini) });
    partes.push({ tipo: "link", valor: url });
    ultimo = ini + url.length;
  }
  if (ultimo < s.length) partes.push({ tipo: "texto", valor: s.slice(ultimo) });
  return partes;
}

/** Anexo exibido como imagem dentro do balão. */
export const ehImagem = (tipo: string | null | undefined, url: string | null | undefined) =>
  !!url && /^https?:\/\//.test(url) && (/imag|image|foto/i.test(String(tipo ?? "")) || /\.(png|jpe?g|gif|webp)(\?|$)/i.test(url));
