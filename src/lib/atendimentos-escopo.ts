import type { Row } from "./row";

/** Defesa visual adicional; o banco é a autoridade, inclusive nas buscas e mensagens. */
export function atendimentoNoEscopo(a: Row, o: { gestor: boolean; usuarioId: string; empresaId: string; participa: boolean; departamentoPermitido: boolean }): boolean {
  if (!o.usuarioId || !o.empresaId || String(a["empresa_id"] ?? "") !== o.empresaId) return false;
  if (o.gestor) return true;
  const responsavel = String(a["usuario_responsavel_id"] ?? a["responsavel_id"] ?? "");
  if (responsavel === o.usuarioId || o.participa) return true;
  return !responsavel && o.departamentoPermitido;
}

/**
 * Mudança de departamento pelo chat. Sair da Triagem (sem departamento) é classificação:
 * quem assumiu continua responsável e nada depende do registro de participação.
 * Sair de um departamento é transferência: libera o responsável para a nova fila e
 * exige a participação de quem transferiu, para ele não perder o acesso à conversa.
 */
export function planoMudancaDepartamento(o: { origem: string; destino: string; responsavel: string; usuarioId: string }) {
  const trocou = o.origem !== o.destino;
  const transferencia = trocou && o.origem !== "";
  const classificacao = trocou && o.origem === "";
  return {
    trocou, transferencia, classificacao,
    liberaResponsavel: transferencia,
    exigeParticipacao: transferencia && o.usuarioId !== "",
    // Classificação sem responsável: registra quem classificou, sem bloquear se o banco recusar.
    tentaParticipacao: classificacao && o.usuarioId !== "" && o.responsavel !== o.usuarioId,
    avisaEquipe: transferencia || (classificacao && o.responsavel === ""),
  };
}

/** Texto do aviso quando a participação não pôde ser gravada (a causa técnica vai só para o console). */
export function avisoParticipacaoRecusada(erro: { code?: string | undefined } | null | undefined): string {
  const base = "Não foi possível preservar sua participação. A transferência não foi realizada.";
  return erro?.code === "42501" ? `${base} O banco de dados recusou o registro por regra de acesso.` : base;
}
