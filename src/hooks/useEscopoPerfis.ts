import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { ehCondominio } from "@/components/empresas/GestaoCondominial";
import { useClassificacoes } from "@/components/parceiros/ClassificacaoField";
import { rowId, useTableRows } from "@/lib/crud";
import { tabelaLeitura } from "@/lib/procedures-lista";
import { pick, type Row } from "@/lib/row";
import { useAudit } from "@/lib/audit";

/** Valores fixos do seletor de escopo (ficam no topo da lista). */
export const ESCOPO_EMPRESA = "__empresa__";
export const ESCOPO_MODELOS = "__modelos__";

/** Condomínios que a empresa ativa cadastrou ou administra, em ordem alfabética. */
export function useCondominiosDaEmpresa() {
  const { empresaId } = useAudit();
  const empresa = empresaId === undefined ? "" : String(empresaId);
  const { data: classificacoes = [] } = useClassificacoes();
  const { data: proprios = [] } = useTableRows("parceiros");
  const { data: administrados = [] } = useQuery({
    queryKey: ["table", "empresas", "carteira-administradora", empresa],
    enabled: !!empresa,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await tabelaLeitura("empresas").eq("administradora_id" as never, empresa as never);
      if (error) return [] as Row[];
      return (data ?? []) as Row[];
    },
  });
  return useMemo(() => {
    const m = new Map<string, string>();
    for (const r of [...proprios, ...administrados]) {
      const id = String(rowId(r) ?? "");
      if (!id || id === empresa || !ehCondominio(classificacoes, String(r["classificacao_id"] ?? "") || undefined)) continue;
      m.set(id, String(pick(r, ["titulo", "nome_fantasia", "nome", "razao_social"]) ?? "—"));
    }
    return [...m.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label, "pt-BR", { sensitivity: "base" }));
  }, [proprios, administrados, classificacoes, empresa]);
}

/**
 * Perfis do escopo escolhido: a empresa ativa (com os modelos do sistema) ou um condomínio dela
 * (os perfis do condomínio + os modelos). `alvoId` é quem recebe perfis novos e importados.
 */
export function usePerfisDoEscopo(escopo: string) {
  const { empresaId } = useAudit();
  const condId = escopo === ESCOPO_EMPRESA || escopo === ESCOPO_MODELOS ? "" : escopo;
  const { data: daEmpresa = [], isLoading } = useTableRows("perfil");
  const { data: doCondominio = [], isLoading: carregandoCond } = useQuery({
    queryKey: ["table", "perfil", "escopo", condId],
    enabled: !!condId,
    queryFn: async () => {
      const { data, error } = await tabelaLeitura("perfil").eq("empresa_id" as never, condId as never);
      if (error) throw error;
      return ((data ?? []) as Row[]).filter((p) => Number(p["ordem"] ?? 1) > 0);
    },
  });
  const perfis = useMemo(
    () => (condId ? [...daEmpresa.filter((p) => !p["empresa_id"]), ...doCondominio] : daEmpresa),
    [condId, daEmpresa, doCondominio],
  );
  return {
    perfis,
    carregando: isLoading || (!!condId && carregandoCond),
    condominio: !!condId,
    alvoId: condId ? condId : empresaId,
    vertical: condId ? ("condominio" as const) : ("geral" as const),
  };
}
