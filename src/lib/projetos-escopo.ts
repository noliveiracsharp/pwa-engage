import type { EscopoUsuario } from "@/lib/escopo-usuario";
import type { Row } from "@/lib/row";

/** Regras de tela do perfil gestor em Projetos. A trava real fica no banco
 *  (supabase/sql/conectcon-perfil-gestor-projetos.sql); aqui só se adaptam textos, botões e avisos. */

const mesmo = (v: unknown, id: string) => v !== undefined && v !== null && id !== "" && String(v) === id;
const lista = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

/** Gestor do projeto ou quem o criou: acompanha o projeto inteiro, mesmo sem perfil de gestão. */
export function donoDoProjeto(projeto: Row | null | undefined, escopo: EscopoUsuario): boolean {
  if (!projeto) return false;
  return mesmo(projeto["gestor_id"], escopo.usuarioId) || mesmo(projeto["criado_por"], escopo.usuarioId);
}

/** Enxerga todas as tarefas do projeto (números, impressão e exclusão fazem sentido). */
export function visaoCompletaDoProjeto(projeto: Row | null | undefined, escopo: EscopoUsuario): boolean {
  return escopo.gestor || donoDoProjeto(projeto, escopo);
}

/** O usuário continua acompanhando a tarefa? Espelha a regra do banco: responsável, quem abriu,
 *  responsável por uma atividade dela, ou dono do projeto. Gestor sempre acompanha. */
export function acompanhaTarefa(p: {
  tarefa: Row; responsaveis: string[]; atividades: Row[]; escopo: EscopoUsuario; projeto?: Row | null | undefined;
}): boolean {
  const { escopo, tarefa } = p;
  if (escopo.gestor || !escopo.usuarioId) return true;
  if (p.responsaveis.includes(escopo.usuarioId) || mesmo(tarefa["criado_por"], escopo.usuarioId)) return true;
  if (donoDoProjeto(p.projeto, escopo)) return true;
  const id = String(tarefa["id"] ?? "");
  return p.atividades.some((a) => String(a["tarefa_id"] ?? "") === id && lista(a["responsaveis"]).includes(escopo.usuarioId));
}

/** Ao salvar estes responsáveis, quem não é gestor deixa de ver a tarefa? (pede confirmação antes) */
export function deixaDeVerTarefa(p: {
  tarefa: Row; responsaveisAtuais: string[]; novosResponsaveis: string[];
  escopo: EscopoUsuario; atividades: Row[]; projeto?: Row | null | undefined;
}): boolean {
  if (!p.responsaveisAtuais.includes(p.escopo.usuarioId)) return false;
  return !acompanhaTarefa({ tarefa: p.tarefa, responsaveis: p.novosResponsaveis, atividades: p.atividades, escopo: p.escopo, projeto: p.projeto });
}

/** Ao tirar-se de uma atividade, quem não é gestor deixa de ver a tarefa dela? */
export function deixaDeVerPelaAtividade(p: {
  tarefa: Row; responsaveisTarefa: string[]; atividadeId: string; responsaveisAtuais: string[]; novosResponsaveis: string[];
  escopo: EscopoUsuario; atividades: Row[]; projeto?: Row | null | undefined;
}): boolean {
  const eu = p.escopo.usuarioId;
  if (!p.responsaveisAtuais.includes(eu) || p.novosResponsaveis.includes(eu)) return false;
  const depois = p.atividades.map((a) => (String(a["id"] ?? "") === p.atividadeId ? { ...a, responsaveis: p.novosResponsaveis } : a));
  return !acompanhaTarefa({ tarefa: p.tarefa, responsaveis: p.responsaveisTarefa, atividades: depois, escopo: p.escopo, projeto: p.projeto });
}

export const AVISO_ESCOPO_PROJETOS = "Você está vendo os projetos e as tarefas em que participa. A visão de toda a equipe é do perfil de gestão.";
export const AVISO_ESCOPO_PROJETO = "Neste projeto você vê só as tarefas em que participa; o andamento abaixo considera apenas elas.";
