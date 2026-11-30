-- Execute no SQL Editor do banco próprio. Reaplicável, sem excluir cartões/faturas.
-- Requer fin_rpc_empresa (conectcon-financeiro-procedures-seguranca.sql).
BEGIN;
CREATE INDEX IF NOT EXISTS idx_fin_cartoes_empresa_cartao_venc
  ON public.financeiro_titulos (empresa_id, cartao_id, vencimento)
  INCLUDE (status, valor) WHERE cartao_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cartoes_empresa ON public.despesas_cartoes (empresa_id);

CREATE OR REPLACE FUNCTION public.fn_financeiro_cartoes_painel(p_empresa_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id); v_cartoes jsonb; v_titulos jsonb; v_contas jsonb;
BEGIN
  IF auth.uid() IS NULL OR v IS NULL THEN
    RAISE EXCEPTION 'Empresa não autorizada' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'descricao', c.descricao, 'bandeira', c.bandeira, 'final4', c.final4,
    'conta_bancaria_id', c.conta_bancaria_id, 'conta_descricao', b.descricao,
    'limite_total', c.limite_total, 'limite_mensal', c.limite_mensal,
    'cartao_titular_id', c.cartao_titular_id, 'dia_fechamento', c.dia_fechamento,
    'dia_vencimento', c.dia_vencimento, 'melhor_dia_compra', c.melhor_dia_compra,
    'ativo', c.ativo) ORDER BY c.descricao, c.id), '[]'::jsonb)
  INTO v_cartoes FROM public.despesas_cartoes c
  LEFT JOIN public.financeiro_contas_bancarias b ON b.id = c.conta_bancaria_id AND b.empresa_id = v
  WHERE c.empresa_id = v;

  -- Group by card/month/status: no full title download or 1000-row truncation.
  -- All months retained: future installments beyond the chart still consume limit.
  -- Inactive cards included: cancelling plastic does not extinguish installments.
  SELECT coalesce(jsonb_agg(jsonb_build_object('cartao_id', x.cartao_id,
    'vencimento', x.mes, 'status', x.status, 'valor', x.valor, 'quantidade', x.quantidade)
    ORDER BY x.cartao_id, x.mes, x.status), '[]'::jsonb)
  INTO v_titulos FROM (
    SELECT t.cartao_id, date_trunc('month', t.vencimento)::date AS mes,
      coalesce(t.status, 'aberto') AS status, sum(t.valor) AS valor, count(t.id) AS quantidade
    FROM public.financeiro_titulos t
    JOIN public.despesas_cartoes c ON c.id = t.cartao_id AND c.empresa_id = v
    WHERE t.empresa_id = v AND coalesce(t.status, 'aberto') <> 'cancelado'
    GROUP BY t.cartao_id, date_trunc('month', t.vencimento)::date, coalesce(t.status, 'aberto')
  ) x;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'descricao', b.descricao) ORDER BY b.descricao, b.id), '[]'::jsonb)
    INTO v_contas FROM public.financeiro_contas_bancarias b WHERE b.empresa_id=v;
  RETURN jsonb_build_object('cartoes', v_cartoes, 'titulos', v_titulos, 'contas', v_contas);
END $$;
REVOKE ALL ON FUNCTION public.fn_financeiro_cartoes_painel(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_financeiro_cartoes_painel(uuid) TO authenticated;

-- Import checks use the same authorized scope; no silent failure that duplicates invoices.
CREATE OR REPLACE FUNCTION public.fn_financeiro_cartao_fatura_existentes(p_empresa_id uuid, p_vencimento date)
RETURNS TABLE (cartao_id uuid, descricao text, valor numeric, parcela_n integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id);
BEGIN
  IF auth.uid() IS NULL OR v IS NULL THEN RAISE EXCEPTION 'Empresa não autorizada' USING ERRCODE = '42501'; END IF;
  IF p_vencimento IS NULL THEN RAISE EXCEPTION 'Informe o vencimento'; END IF;
  RETURN QUERY SELECT t.cartao_id, t.descricao::text, t.valor::numeric, t.parcela_n::integer
    FROM public.financeiro_titulos t JOIN public.despesas_cartoes c ON c.id=t.cartao_id AND c.empresa_id=v
    WHERE t.empresa_id=v AND t.vencimento=p_vencimento ORDER BY t.id;
END $$;
REVOKE ALL ON FUNCTION public.fn_financeiro_cartao_fatura_existentes(uuid,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_financeiro_cartao_fatura_existentes(uuid,date) TO authenticated;

-- Preserve legacy rows, enforce four digits on new/edited cards, never store full PAN.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.despesas_cartoes'::regclass AND conname='cartao_final4_valido') THEN
    ALTER TABLE public.despesas_cartoes ADD CONSTRAINT cartao_final4_valido
      CHECK (final4 IS NULL OR final4::text ~ '^[0-9]{4}$') NOT VALID;
  END IF;
END $$;
ANALYZE public.financeiro_titulos;
ANALYZE public.despesas_cartoes;
NOTIFY pgrst, 'reload schema';
COMMIT;