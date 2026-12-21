-- Executar antes de publicar cobranca-regua-v26.ts.
-- Só cria uma consulta de taxas para o serviço; não altera títulos, contas, RLS ou permissões de telas.
BEGIN;
CREATE OR REPLACE FUNCTION public.cobranca_pix_conta(p_titulo_id uuid, p_empresa_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object('multa_percentual', c.multa_percentual,
                            'juros_mensal_percentual', c.juros_mensal_percentual)
  FROM public.financeiro_titulos t
  JOIN public.financeiro_contas_bancarias c ON c.id = t.conta_bancaria_id AND c.empresa_id = t.empresa_id
  WHERE t.id = p_titulo_id AND t.empresa_id = p_empresa_id AND t.tipo = 'receber';
$$;
REVOKE ALL ON FUNCTION public.cobranca_pix_conta(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cobranca_pix_conta(uuid, uuid) TO service_role;
COMMIT;