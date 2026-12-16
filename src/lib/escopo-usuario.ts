import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { pick, type Row } from "@/lib/row";

/** Escopo de leitura do usuário: gestor vê a equipe toda; os demais, só o que é deles. */
export type EscopoUsuario = { gestor: boolean; usuarioId: string };

/** Enquanto o script não foi rodado (ou a consulta falha), ninguém perde visão: a trava real fica no banco. */
export const ESCOPO_ABERTO: EscopoUsuario = { gestor: true, usuarioId: "" };

/** Lê a resposta de fn_meu_escopo; sem linha válida, mantém o escopo aberto. */
export function escopoDe(dados: unknown, isMaster = false): EscopoUsuario {
  const linha = (Array.isArray(dados) ? dados[0] : dados) as Row | null | undefined;
  if (!linha || typeof linha !== "object") return ESCOPO_ABERTO;
  return { gestor: isMaster || linha["gestor"] !== false, usuarioId: String(linha["usuario_id"] ?? "") };
}

/** A Oferta é do usuário quando ele é o vendedor ou quem a criou (mesma regra de app_oferta_minha no banco). */
export function ofertaNoEscopo(oferta: Row, escopo: EscopoUsuario): boolean {
  if (escopo.gestor) return true;
  if (!escopo.usuarioId) return false;
  return [pick(oferta, ["usuario_id", "vendedor_id"]), oferta["criado_por"], oferta["created_by"]]
    .some((v) => v !== undefined && v !== null && String(v) === escopo.usuarioId);
}

/** Vendedor aplicado no filtro: quem não é gestor fica sempre preso em si mesmo. */
export function vendedorDoFiltro(escolhido: string, escopo: EscopoUsuario): string {
  return escopo.gestor || !escopo.usuarioId ? escolhido : escopo.usuarioId;
}

export function useMeuEscopo(): EscopoUsuario & { carregando: boolean } {
  const { usuario, isMaster, loading } = useAuth();
  const uid = usuario ? String(pick(usuario, ["id"]) ?? "") : "";
  const { data, isLoading } = useQuery({
    queryKey: ["meu-escopo", uid, isMaster],
    enabled: !loading && !!uid,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<EscopoUsuario> => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: linhas, error } = await (supabase.rpc as any)("fn_meu_escopo");
      return error ? ESCOPO_ABERTO : escopoDe(linhas, isMaster);
    },
  });
  return { ...(data ?? ESCOPO_ABERTO), carregando: isLoading };
}
