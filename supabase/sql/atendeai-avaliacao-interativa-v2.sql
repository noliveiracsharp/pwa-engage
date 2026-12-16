-- Avaliação 0 a 5: aceita nota 0, reconhece etapas encerradas por nome/status e funciona mesmo após trocar o número (instância).
CREATE OR REPLACE FUNCTION public.csat_webhook_avaliar(
  p_token text, p_telefone text, p_nota integer, p_texto text, p_externo text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_inst public.empresas_instancias%ROWTYPE; v_fone text; v_pessoa uuid; v_at uuid; v_msg text; v_mid uuid;
BEGIN
  IF length(coalesce(p_token,'')) < 20 OR p_nota NOT BETWEEN 0 AND 5 THEN RETURN jsonb_build_object('avaliado', false); END IF;
  SELECT * INTO v_inst FROM public.empresas_instancias WHERE webhook_token = p_token;
  IF NOT FOUND THEN RETURN jsonb_build_object('avaliado', false); END IF;
  IF p_externo IS NOT NULL AND EXISTS (SELECT 1 FROM public.atendimentos_mensagem WHERE externo_id = p_externo) THEN
    RETURN jsonb_build_object('avaliado', true, 'duplicada', true);
  END IF;

  v_fone := regexp_replace(coalesce(p_telefone,''),'\D','','g');
  IF length(v_fone) < 8 THEN RETURN jsonb_build_object('avaliado', false); END IF;
  SELECT id INTO v_pessoa FROM public.pessoas
   WHERE empresa_id = v_inst.empresa_id AND right(regexp_replace(coalesce(telefone,''),'\D','','g'), 10) = right(v_fone, 10) LIMIT 1;
  IF v_pessoa IS NULL THEN RETURN jsonb_build_object('avaliado', false); END IF;

  -- Já existe atendimento aberto: a mensagem pertence a ele (fluxo normal).
  IF EXISTS (SELECT 1 FROM public.atendimentos a WHERE coalesce(to_jsonb(a)->>'pessoas_id', to_jsonb(a)->>'pessoa_id')::uuid = v_pessoa AND a.empresa_id = v_inst.empresa_id
      AND NOT EXISTS (SELECT 1 FROM public.kanban_etapas e WHERE e.id = coalesce(to_jsonb(a)->>'kanban_etapa_id', to_jsonb(a)->>'kanban_etapas_id')::uuid AND (e.is_default_encerrado = true OR lower(coalesce(to_jsonb(e)->>'status','')) LIKE 'encerrad%' OR lower(coalesce(e.nome,'')) LIKE 'encerrad%'))) THEN
    RETURN jsonb_build_object('avaliado', false);
  END IF;

  SELECT a.id INTO v_at FROM public.atendimentos a
   JOIN public.kanban_etapas e ON e.id = coalesce(to_jsonb(a)->>'kanban_etapa_id', to_jsonb(a)->>'kanban_etapas_id')::uuid AND (e.is_default_encerrado = true OR lower(coalesce(to_jsonb(e)->>'status','')) LIKE 'encerrad%' OR lower(coalesce(e.nome,'')) LIKE 'encerrad%')
   WHERE coalesce(to_jsonb(a)->>'pessoas_id', to_jsonb(a)->>'pessoa_id')::uuid = v_pessoa AND a.empresa_id = v_inst.empresa_id AND a.nota IS NULL
     AND coalesce(a.updated_at, a.created_at) > now() - interval '48 hours'
   ORDER BY coalesce(a.updated_at, a.created_at) DESC LIMIT 1;
  IF v_at IS NULL THEN RETURN jsonb_build_object('avaliado', false); END IF;

  INSERT INTO public.atendimentos_mensagem(atendimento_id, mensagem, tipo_midia, remetente_tipo, empresa_id, instancia_id, externo_id)
  VALUES (v_at, left(coalesce(p_texto,''), 4000), 'texto', 'cliente', v_inst.empresa_id, v_inst.id, p_externo);
  UPDATE public.atendimentos SET nota = p_nota WHERE id = v_at;

  SELECT nullif(trim(csat_msg_agradecimento), '') INTO v_msg FROM public.empresas WHERE id = v_inst.empresa_id;
  v_msg := coalesce(v_msg, 'Muito obrigado pela sua avaliação! Registramos sua nota com sucesso. Se precisar de um novo atendimento, estamos à sua disposição. 👋');
  INSERT INTO public.atendimentos_mensagem(atendimento_id, mensagem, tipo_midia, remetente_tipo, empresa_id, instancia_id)
  VALUES (v_at, v_msg, 'texto', 'robo', v_inst.empresa_id, v_inst.id) RETURNING id INTO v_mid;

  RETURN jsonb_build_object('avaliado', true, 'atendimento_id', v_at, 'telefone', v_fone, 'mensagem', v_msg, 'mensagem_id', v_mid,
    'instancia', jsonb_build_object('id', v_inst.id, 'tipo', v_inst.tipo, 'tipo_envio', to_jsonb(v_inst)->>'tipo_envio',
       'instance_id', v_inst.instance_id, 'token', v_inst.token, 'client_token', to_jsonb(v_inst)->>'client_token',
       'n8n_webhook_url', to_jsonb(v_inst)->>'n8n_webhook_url', 'nome', v_inst.nome));
END $$;

REVOKE ALL ON FUNCTION public.csat_webhook_avaliar(text, text, integer, text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.csat_webhook_avaliar(text, text, integer, text, text) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
