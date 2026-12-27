/** Nome que o cliente vê no atendimento: o "Nome no atendimento" do cadastro do usuário
 *  ou, em branco, o nome de sempre. Notas internas, relatórios e auditoria usam o nome real. */

export const COLUNA_NOME_ATENDIMENTO = "nome_atendimento";
export const TAMANHO_NOME_ATENDIMENTO = 40;
export const AJUDA_NOME_ATENDIMENTO =
  "Nome que o cliente vê nas mensagens e chamadas do Atendimento, no lugar do seu nome. Se ficar em branco, o sistema usa o seu nome. A equipe continua vendo quem enviou.";

type Linha = Record<string, unknown> | null | undefined;

const texto = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** Limpa o que foi digitado: sem quebras de linha, sem marcação do WhatsApp (* _ ~ `) e com tamanho limitado. */
export function normalizarNomeAtendimento(v: unknown): string {
  return texto(v)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[*_~`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, TAMANHO_NOME_ATENDIMENTO)
    .trim();
}

/** Nome de atendimento informado no cadastro; vazio quando o usuário não definiu (ou a coluna ainda não existe). */
export function apelidoAtendimento(usuario: Linha): string {
  return normalizarNomeAtendimento(usuario?.[COLUNA_NOME_ATENDIMENTO]);
}

/** Nome mostrado ao cliente: o de atendimento quando preenchido; senão o nome real recebido. */
export function nomeParaCliente(usuario: Linha, nomeReal: string): string {
  return apelidoAtendimento(usuario) || nomeReal;
}

/** O cadastro já tem o campo? (antes do script do banco a tela não o oferece, para não falhar ao salvar). */
export function temNomeAtendimento(usuario: Linha): boolean {
  return !!usuario && COLUNA_NOME_ATENDIMENTO in usuario;
}

/** Identificação interna, sem substituir o nome real nem repetir nomes iguais. */
export function nomeParaEquipe(usuario: Linha, nomeReal: string): string {
  const apelido = apelidoAtendimento(usuario);
  return apelido && apelido.localeCompare(nomeReal.trim(), "pt-BR", { sensitivity: "base" }) !== 0
    ? `${nomeReal} (${apelido})` : nomeReal;
}
