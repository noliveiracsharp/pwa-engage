/** Regras puras de tela do Radar de Leads para o perfil gestor (a trava real fica no banco). */
import type { Row } from "@/lib/row";

export const AVISO_MEUS_LEADS = "Você está vendo apenas os leads sob sua responsabilidade. Os demais ficam com a gestão.";
export const AVISO_SEQUENCIA_GESTAO = "Somente perfis de gestão alteram a sequência de abordagem. Você pode disparar os envios dos seus leads.";

/** Valor no formato das opções fixas do seletor, para ficar no topo da lista. */
export const SEM_RESPONSAVEL = "__sem__";
export const TODOS_RESPONSAVEIS = "todos";

export type OpcaoResponsavel = { id: string; nome: string };

/** Usuários ativos da empresa, em ordem alfabética, para a gestão escolher o responsável. */
export function opcoesResponsavel(usuarios: Row[], empresaId: string | null | undefined): OpcaoResponsavel[] {
  if (!empresaId) return [];
  return usuarios
    .filter((u) => String(u["empresa_id"] ?? "") === String(empresaId) && u["status"] !== false && u["ativo"] !== false)
    .map((u) => ({ id: String(u["id"] ?? ""), nome: String(u["nome"] ?? u["email"] ?? "").trim() }))
    .filter((u) => u.id && u.nome)
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

export const responsavelDoLead = (l: Row) => String(l["responsavel_id"] ?? "") || SEM_RESPONSAVEL;

/** Filtro da gestão: todos, sem responsável ou um usuário. */
export function filtrarPorResponsavel(fila: Row[], filtro: string): Row[] {
  if (!filtro || filtro === TODOS_RESPONSAVEIS) return fila;
  return fila.filter((l) => responsavelDoLead(l) === filtro);
}

/** Texto do aviso após colocar empresas na fila. */
export function resumoEnvioFila(adicionados: number, jaNaFila: number): string {
  const partes: string[] = [];
  if (adicionados) partes.push(`${adicionados} empresa(s) enviada(s) para a fila do SDR`);
  if (jaNaFila) partes.push(`${jaNaFila} já estava(m) na fila${adicionados ? "" : " com outro responsável"}`);
  return partes.length ? `${partes.join(" · ")}.` : "Nenhuma empresa enviada.";
}
