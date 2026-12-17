-- =====================================================================
-- ConectCon HUB — Reembolsos: datas de pagamento na lista
-- Rode inteiro no SQL Editor, depois de atendeai-reembolsos-consolidado.sql.
-- Idempotente: pode rodar mais de uma vez. Não cria tabela nem altera registros.
--
-- Entrega à tela de Reembolsos as contas a pagar de cada reembolso (vencimento,
-- valor, situação e favorecido), para quem lançou saber quando recebe mesmo sem
-- acesso ao Financeiro.
--   Master            => empresa escolhida no topo
--   perfil de gestão  => todos os reembolsos da própria empresa
--   demais            => só as contas dos reembolsos que a própria pessoa lançou
-- Enquanto este script não rodar, a tela lê as mesmas contas pelo caminho antigo.
-- =====================================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.fn_reembolsos_pagamentos(p_empresa_id uuid DEFAULT NULL)
RETURNS TABLE (id uuid, origem_id uuid, parcela_n integer, vencimento date, valor numeric,
               valor_pago numeric, status text, pago_em text, parceiro_id uuid, favorecido text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
DECLARE v_emp uuid; v_master boolean := coalesce(public.app_is_master(), false);
  v_tudo boolean := true; v_me uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sessão não identificada.' USING ERRCODE = '42501'; END IF;
  -- Só o Master escolhe outra empresa; os demais ficam sempre na própria.
  v_emp := CASE WHEN v_master THEN coalesce(p_empresa_id, public.app_usuario_empresa_id())
                ELSE public.app_usuario_empresa_id() END;
  IF v_emp IS NULL THEN RETURN; END IF;
  IF NOT v_master AND NOT EXISTS (
    SELECT 1 FROM public.usuarios u
      JOIN public.menu m ON m.perfil_id = u.perfil_id
      JOIN public.funcoes f ON f.id = m.funcoes_id
     WHERE (u.id::text = auth.uid()::text OR to_jsonb(u)->>'auth_user_id' = auth.uid()::text
            OR lower(u.email) = lower(coalesce(auth.jwt()->>'email', '')))
       AND f.path = '/reembolsos' AND f.status IS DISTINCT FROM false AND m.can_read IS TRUE
  ) THEN
    RAISE EXCEPTION 'Perfil sem acesso a Reembolsos.' USING ERRCODE = '42501';
  END IF;
  -- Perfil gestor (quando instalado): quem não é gestor vê só o que lançou.
  IF to_regprocedure('public.app_ve_tudo()') IS NOT NULL AND to_regprocedure('public.app_meu_usuario_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.app_ve_tudo(), public.app_meu_usuario_id()' INTO v_tudo, v_me;
  END IF;
  RETURN QUERY
    SELECT t.id, t.origem_id, coalesce(t.parcela_n, 1)::integer, t.vencimento::date, t.valor::numeric,
           coalesce(nullif(to_jsonb(t)->>'valor_pago', '')::numeric, 0),
           coalesce(nullif(to_jsonb(t)->>'status', ''), 'aberto'),
           left(to_jsonb(t)->>'pago_em', 10),
           t.parceiro_id,
           (SELECT coalesce(nullif(to_jsonb(e)->>'nome_fantasia', ''), nullif(to_jsonb(e)->>'razao_social', ''), to_jsonb(e)->>'nome')
              FROM public.empresas e WHERE e.id = t.parceiro_id)
      FROM public.financeiro_titulos t
      JOIN public.despesas_lancamentos l ON l.id = t.origem_id AND l.empresa_id = t.empresa_id
     WHERE t.empresa_id = v_emp AND t.origem_tipo = 'reembolso'
       AND (coalesce(v_tudo, false) OR l.usuario_id = v_me)
     ORDER BY t.origem_id, coalesce(t.parcela_n, 1);
END $$;

REVOKE ALL ON FUNCTION public.fn_reembolsos_pagamentos(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_reembolsos_pagamentos(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Conferência: quantas contas de reembolso existem por situação.
SELECT coalesce(to_jsonb(t)->>'status', 'aberto') AS situacao, count(*) AS contas, sum(t.valor) AS total
  FROM public.financeiro_titulos t WHERE t.origem_tipo = 'reembolso' GROUP BY 1 ORDER BY 1;
