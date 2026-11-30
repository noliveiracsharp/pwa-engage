-- Desempenho: itens de rateio do Financeiro e consultas de fundo (avisos, chat, atendimentos).
-- Rode uma vez no SQL Editor; pode rodar de novo. Requer public.fin_rpc_empresa.

-- 1) Itens dos títulos da tela em UMA consulta indexada (SECURITY DEFINER: valida a empresa uma vez,
--    sem avaliar a política de RLS linha a linha, que estourava o limite de 8s).
DROP FUNCTION IF EXISTS public.fn_financeiro_titulos_itens_resumo(uuid, uuid[]);
CREATE FUNCTION public.fn_financeiro_titulos_itens_resumo(p_empresa_id uuid DEFAULT NULL, p_titulo_ids uuid[] DEFAULT '{}')
RETURNS SETOF public.financeiro_titulos_itens
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id);
BEGIN
  IF v IS NULL OR p_titulo_ids IS NULL OR cardinality(p_titulo_ids) = 0 THEN RETURN; END IF;
  RETURN QUERY
    SELECT i.* FROM public.financeiro_titulos_itens i
    JOIN public.financeiro_titulos t ON t.id = i.titulo_id AND t.empresa_id = v
    WHERE i.titulo_id = ANY (p_titulo_ids)
    ORDER BY i.titulo_id, i.created_at;
END $$;
REVOKE ALL ON FUNCTION public.fn_financeiro_titulos_itens_resumo(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_financeiro_titulos_itens_resumo(uuid, uuid[]) TO authenticated;

-- 2) Índices das consultas que estouravam o tempo limite.
DO $$
BEGIN
  IF to_regclass('public.financeiro_titulos_itens') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_fin_titulos_itens_titulo ON public.financeiro_titulos_itens (titulo_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_fin_titulos_itens_empresa_titulo ON public.financeiro_titulos_itens (empresa_id, titulo_id);
  END IF;
  IF to_regclass('public.financeiro_titulos') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_fin_titulos_empresa_tipo_venc ON public.financeiro_titulos (empresa_id, tipo, vencimento);
    CREATE INDEX IF NOT EXISTS idx_fin_titulos_serie_manual ON public.financeiro_titulos (tipo, origem_tipo, origem_id);
  END IF;
  IF to_regclass('public.projetos_eventos') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_projetos_eventos_usuario_data ON public.projetos_eventos (usuario_id, created_at DESC);
  END IF;
  IF to_regclass('public.chat_interno_canais') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_chat_canais_empresa_tipo ON public.chat_interno_canais (empresa_id, tipo);
  END IF;
  IF to_regclass('public.atendimentos') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_atendimentos_empresa_id ON public.atendimentos (empresa_id, id);
  END IF;
  IF to_regclass('public.orcamentos') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_orcamentos_usuario_criado ON public.orcamentos (usuario_id, created_at DESC);
  END IF;
END $$;

ANALYZE public.financeiro_titulos;
ANALYZE public.financeiro_titulos_itens;
NOTIFY pgrst, 'reload schema';
