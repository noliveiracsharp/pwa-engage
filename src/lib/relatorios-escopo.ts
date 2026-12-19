import type { EscopoUsuario } from "@/lib/escopo-usuario";
import type { Row } from "@/lib/row";

/** Aviso exibido a quem não é gestor nos relatórios de Ofertas (os números vêm só das Ofertas dele). */
export const AVISO_MINHAS_OFERTAS =
  "Você está vendo apenas as suas Ofertas. A visão de toda a equipe fica com os perfis de gestão.";
/** Relatórios que somam a empresa inteira (caixa, custos, resultado) não têm uma visão "só minha". */
export const AVISO_SO_GESTAO =
  "Este relatório reúne os números de toda a empresa e fica disponível para os perfis de gestão. Fale com o administrador se precisar deste acesso.";
export const AVISO_REGRAS_COMPRAS =
  "As regras de aprovação de compras só podem ser alteradas por um perfil de gestão.";

/**
 * Vendedores listados em "Metas por vendedor": a gestão vê a equipe; os demais, só a própria linha.
 * Sem isso o colega apareceria com R$ 0,00 vendido, porque as Ofertas dele não chegam do banco.
 */
export function vendedoresDoPainel(usuarios: Row[], escopo: EscopoUsuario): Row[] {
  if (escopo.gestor) return usuarios;
  if (!escopo.usuarioId) return [];
  return usuarios.filter((u) => String(u["id"] ?? "") === escopo.usuarioId);
}

/** Metas e probabilidades do funil valem para a equipe toda: além da permissão da tela, exigem gestão. */
export function podeDefinirMetas(podeAlterarTela: boolean, escopo: EscopoUsuario): boolean {
  return podeAlterarTela && escopo.gestor;
}
