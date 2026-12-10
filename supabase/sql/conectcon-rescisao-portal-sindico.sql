-- ConectCon HUB · Rescisão pelo portal do síndico (Meu Condomínio → Configurações).
-- Requer conectcon-rescisao-contratual.sql e cond_atend_eh_gestor (conectcon-atendimentos-sindico-vinculo.sql).
-- Idempotente. Rode inteiro no SQL Editor.
CREATE OR REPLACE FUNCTION public.fn_rescisao_portal_sindico(p_condominio uuid, p_abrir boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid; r public.contratos_rescisoes; t text;
BEGIN
  IF p_condominio IS NULL OR NOT public.cond_atend_eh_gestor(p_condominio) THEN RAISE EXCEPTION 'Sem permissão'; END IF;
  -- Empresa prestadora: contrato registrado > última cobrança > dona do cadastro.
  SELECT c.empresa_id INTO v FROM public.clientes_contratos c WHERE c.cliente_id = p_condominio ORDER BY c.updated_at DESC NULLS LAST LIMIT 1;
  IF v IS NULL THEN
    SELECT t2.empresa_id INTO v FROM public.financeiro_titulos t2
     WHERE t2.parceiro_id = p_condominio AND t2.tipo = 'receber' ORDER BY t2.vencimento DESC LIMIT 1;
  END IF;
  IF v IS NULL THEN SELECT p.empresa_id INTO v FROM public.parceiros p WHERE p.id = p_condominio; END IF;
  IF v IS NULL OR v = p_condominio THEN RETURN jsonb_build_object('disponivel', false); END IF;

  -- Pedido já respondido e em análise: não abre outro.
  SELECT * INTO r FROM public.contratos_rescisoes x
   WHERE x.empresa_id = v AND x.cliente_id = p_condominio AND x.status IN ('respondido','em_retencao','efetivado')
   ORDER BY x.created_at DESC LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('disponivel', true, 'status', r.status, 'protocolo', upper(left(r.id::text, 8)),
      'respondido_em', r.respondido_em);
  END IF;
  IF NOT p_abrir THEN RETURN jsonb_build_object('disponivel', true, 'status', null); END IF;

  SELECT x.token INTO t FROM public.contratos_rescisoes x
   WHERE x.empresa_id = v AND x.cliente_id = p_condominio AND x.status = 'aguardando_cliente' AND x.token IS NOT NULL
   ORDER BY x.created_at DESC LIMIT 1;
  IF t IS NULL THEN
    t := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    INSERT INTO public.contratos_rescisoes (empresa_id, cliente_id, token, status, canal, created_by)
    VALUES (v, p_condominio, t, 'aguardando_cliente', 'portal_sindico', auth.uid());
  END IF;
  RETURN jsonb_build_object('disponivel', true, 'status', 'aguardando_cliente', 'token', t);
END $$;

REVOKE ALL ON FUNCTION public.fn_rescisao_portal_sindico(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rescisao_portal_sindico(uuid, boolean) TO authenticated;
NOTIFY pgrst, 'reload schema';
