import type { Row } from "./row";

/** Defesa visual adicional; o banco é a autoridade, inclusive nas buscas e mensagens. */
export function atendimentoNoEscopo(a: Row, o: { gestor: boolean; usuarioId: string; empresaId: string; participa: boolean; departamentoPermitido: boolean }): boolean {
  if (!o.usuarioId || !o.empresaId || String(a["empresa_id"] ?? "") !== o.empresaId) return false;
  if (o.gestor) return true;
  const responsavel = String(a["usuario_responsavel_id"] ?? a["responsavel_id"] ?? "");
  if (responsavel === o.usuarioId || o.participa) return true;
  return !responsavel && o.departamentoPermitido;
}