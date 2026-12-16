-- Atende.ai — Avaliação interativa do atendimento (nota 1 a 5) sem abrir novo atendimento
-- Rode no SQL Editor do Supabase.

-- 1) Mensagem pós-avaliação configurável por empresa (vazia = texto padrão do sistema)
ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS csat_msg_agradecimento text;

-- 2) Recebe a nota: grava no último atendimento ENCERRADO (até 48h) sem nota,
--    desde que a pessoa não tenha outro atendimento aberto nessa linha.
CREATE OR REPLACE FUNCTION public.csat_webhook_avaliar(
  p_token text, p_telefone text, p_nota integer, p_texto text, p_externo text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_inst public.empresas_instancias%ROWTYPE; v_fone text; v_pessoa uuid; v_at uuid; v_msg text; v_mid uuid;
BEGIN
  IF length(coalesce(p_token,'')) < 20 OR p_nota NOT BETWEEN 1 AND 5 THEN RETURN jsonb_build_object('avaliado', false); END IF;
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
  IF EXISTS (SELECT 1 FROM public.atendimentos a WHERE a.pessoas_id = v_pessoa AND a.instancia_id = v_inst.id
      AND NOT EXISTS (SELECT 1 FROM public.kanban_etapas e WHERE e.id = (to_jsonb(a)->>'kanban_etapa_id')::uuid AND e.is_default_encerrado = true)) THEN
    RETURN jsonb_build_object('avaliado', false);
  END IF;

  SELECT a.id INTO v_at FROM public.atendimentos a
   JOIN public.kanban_etapas e ON e.id = (to_jsonb(a)->>'kanban_etapa_id')::uuid AND e.is_default_encerrado = true
   WHERE a.pessoas_id = v_pessoa AND a.instancia_id = v_inst.id AND a.nota IS NULL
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
