-- Atende.ai — SDR: transbordo do lead para o CRM (Cliente + Oferta no Kanban). Idempotente.
-- Rode depois de atendeai-sdr-abordagem.sql. Tudo ancorado em empresa_id do lead.

ALTER TABLE public.sdr_leads
  ADD COLUMN IF NOT EXISTS parceiro_id uuid,
  ADD COLUMN IF NOT EXISTS orcamento_id uuid,
  ADD COLUMN IF NOT EXISTS convertido_em timestamptz;

CREATE OR REPLACE FUNCTION public.sdr_converter_lead(p_lead uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  l public.sdr_leads; v_parc uuid; v_vend uuid; v_orc uuid; v_tel text; v_obs text;
BEGIN
  SELECT * INTO l FROM public.sdr_leads WHERE id = p_lead;
  IF l.id IS NULL OR NOT (l.empresa_id = ANY (public.app_empresas_leitura())) THEN
    RAISE EXCEPTION 'lead nao encontrado';
  END IF;
  IF l.orcamento_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'orcamento_id', l.orcamento_id, 'ja_existia', true);
  END IF;

  v_tel := nullif(regexp_replace(coalesce(l.whatsapp, l.telefone, ''), '\D', '', 'g'), '');

  SELECT id INTO v_parc FROM parceiros
   WHERE empresa_id = l.empresa_id
     AND ((l.email IS NOT NULL AND lower(email) = lower(l.email))
       OR (v_tel IS NOT NULL AND regexp_replace(coalesce(telefone, ''), '\D', '', 'g') IN (v_tel, '55' || v_tel)))
   LIMIT 1;

  IF v_parc IS NULL THEN
    INSERT INTO parceiros (empresa_id, razao_social, nome_fantasia, email, telefone, is_cliente)
    VALUES (l.empresa_id, coalesce(nullif(l.razao_social, ''), l.nome), l.nome, l.email,
            CASE WHEN v_tel IS NULL THEN NULL ELSE '+' || CASE WHEN length(v_tel) <= 11 THEN '55' || v_tel ELSE v_tel END END,
            true)
    RETURNING id INTO v_parc;
  END IF;

  -- Vendedor: quem converteu; se não for usuário da empresa, roleta de quem recebe leads.
  SELECT u.id INTO v_vend FROM usuarios u WHERE u.id = auth.uid() AND u.empresa_id = l.empresa_id;
  IF v_vend IS NULL THEN
    SELECT u.id INTO v_vend FROM usuarios u
     WHERE u.empresa_id = l.empresa_id AND coalesce(u.recebe_leads, true)
       AND coalesce((to_jsonb(u)->>'ativo')::boolean, true)
     ORDER BY (SELECT max(o.created_at) FROM orcamentos o WHERE o.usuario_id = u.id AND o.origem_lead IS NOT NULL) NULLS FIRST, u.id
     LIMIT 1;
  END IF;

  v_obs := concat_ws(E'\n',
    'Lead do SDR (Radar de Leads)',
    nullif(concat_ws(' · ', l.segmento, l.cidade, l.uf), ''),
    CASE WHEN l.cnpj IS NOT NULL THEN 'CNPJ: ' || l.cnpj END,
    CASE WHEN l.atividade IS NOT NULL THEN 'Atividade: ' || l.atividade END,
    CASE WHEN l.ultimo_envio IS NOT NULL THEN 'Último envio: ' || l.ultimo_envio END);

  INSERT INTO orcamentos (empresa_id, parceiro_id, usuario_id, situacao, descricao, origem_lead,
                          proxima_acao_tipo, proxima_acao_em, proxima_acao_obs)
  VALUES (l.empresa_id, v_parc, v_vend, 'Em andamento', left(v_obs, 500), 'Prospecção ativa',
          'ligacao', now() + interval '1 hour', 'Contato com lead qualificado pelo SDR')
  RETURNING id INTO v_orc;

  INSERT INTO orcamento_interacoes (orcamento_id, empresa_id, usuario_id, tipo, descricao)
  VALUES (v_orc, l.empresa_id, v_vend, 'sistema', v_obs);

  UPDATE public.sdr_leads SET status = 'convertido', cadencia_ativa = false, parceiro_id = v_parc,
         orcamento_id = v_orc, convertido_em = now(), updated_at = now()
   WHERE id = l.id;

  RETURN jsonb_build_object('ok', true, 'orcamento_id', v_orc, 'parceiro_id', v_parc);
END $$;

REVOKE ALL ON FUNCTION public.sdr_converter_lead(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.sdr_converter_lead(uuid) TO authenticated;
