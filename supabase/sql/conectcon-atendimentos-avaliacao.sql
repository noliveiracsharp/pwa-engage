-- ConectCon HUB — Avaliação do atendimento pelo WhatsApp e pelo Portal do cliente. Execute no SQL Editor.
-- Reaplicável. Requer conectcon-suporte-documentos.sql e atendeai-portal-cliente.sql já instalados.
-- Não altera notas já gravadas nem as funções anteriores de avaliação (continuam como reserva).
BEGIN;
DO $req$
BEGIN
  IF to_regprocedure('public.atendimento_esta_encerrado(jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Execute antes o script conectcon-suporte-documentos.sql';
  END IF;
  IF to_regprocedure('public.portal_tel(text)') IS NULL THEN
    RAISE EXCEPTION 'Execute antes o script atendeai-portal-cliente.sql';
  END IF;
END $req$;

-- Instalações antigas podem não ter executado atendeai-avaliacao-interativa.sql.
-- Cria a mensagem opcional antes de a função WhatsApp consultá-la, sem alterar valores existentes.
ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS csat_msg_agradecimento text;

ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS message_id_zapi text;
CREATE INDEX IF NOT EXISTS idx_atend_msg_zapi ON public.atendimentos_mensagem (message_id_zapi) WHERE message_id_zapi IS NOT NULL;

-- 1) WhatsApp. Ordem de busca do protocolo avaliado:
--    a) a mensagem citada na resposta (p_referencia) — vale mesmo com outro chamado aberto e sem limite de 48 h;
--    b) resposta com estrelas (p_explicita) sem citação: último chamado encerrado do telefone (30 dias);
--    c) número solto ("5"): regra anterior — encerrado há até 48 h e sem chamado aberto, para não confundir com menus do robô.
CREATE OR REPLACE FUNCTION public.csat_webhook_avaliar_v2(
  p_token text, p_telefone text, p_nota integer, p_texto text, p_externo text DEFAULT NULL,
  p_referencia text DEFAULT NULL, p_explicita boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_inst public.empresas_instancias%ROWTYPE; v_fone text; v_pessoas uuid[]; v_at uuid; v_msg text; v_mid uuid; v_envio jsonb;
  v_explicita boolean := coalesce(p_explicita, false);
BEGIN
  IF length(coalesce(p_token,'')) < 20 OR p_nota IS NULL OR p_nota NOT BETWEEN 0 AND 5 THEN RETURN jsonb_build_object('avaliado', false); END IF;
  SELECT * INTO v_inst FROM public.empresas_instancias WHERE webhook_token = p_token;
  IF NOT FOUND THEN RETURN jsonb_build_object('avaliado', false); END IF;
  IF p_externo IS NOT NULL AND EXISTS (SELECT 1 FROM public.atendimentos_mensagem WHERE externo_id = p_externo) THEN
    RETURN jsonb_build_object('avaliado', true, 'duplicada', true);
  END IF;

  v_fone := regexp_replace(coalesce(p_telefone,''),'\D','','g');
  IF length(v_fone) < 8 THEN RETURN jsonb_build_object('avaliado', false); END IF;
  SELECT array_agg(p.id) INTO v_pessoas FROM public.pessoas p
   WHERE p.empresa_id = v_inst.empresa_id AND EXISTS (
     SELECT 1 FROM unnest(ARRAY[to_jsonb(p)->>'telefone', to_jsonb(p)->>'celular', to_jsonb(p)->>'whatsapp']) f(v)
      WHERE length(regexp_replace(coalesce(f.v,''),'\D','','g')) >= 8
        AND right(regexp_replace(f.v,'\D','','g'), 10) = right(v_fone, 10));
  v_pessoas := coalesce(v_pessoas, '{}'::uuid[]);

  SELECT nullif(trim(csat_msg_agradecimento), '') INTO v_msg FROM public.empresas WHERE id = v_inst.empresa_id;
  v_msg := coalesce(v_msg, 'Muito obrigado pela sua avaliação! Registramos sua nota com sucesso. Se precisar de um novo atendimento, estamos à sua disposição. 👋');
  v_envio := jsonb_build_object('telefone', v_fone, 'mensagem', v_msg,
    'instancia', jsonb_build_object('id', v_inst.id, 'tipo', v_inst.tipo, 'tipo_envio', to_jsonb(v_inst)->>'tipo_envio',
       'instance_id', v_inst.instance_id, 'token', v_inst.token, 'client_token', to_jsonb(v_inst)->>'client_token',
       'n8n_webhook_url', to_jsonb(v_inst)->>'n8n_webhook_url', 'nome', v_inst.nome));

  -- a) Resposta citando a mensagem da pesquisa: é aquele protocolo, sem adivinhar.
  IF nullif(p_referencia, '') IS NOT NULL THEN
    SELECT a.id INTO v_at FROM public.atendimentos_mensagem m JOIN public.atendimentos a ON a.id = m.atendimento_id
     WHERE m.message_id_zapi = p_referencia AND a.empresa_id = v_inst.empresa_id AND a.pessoas_id = ANY(v_pessoas)
       AND (v_explicita OR coalesce(m.mensagem, '') ~* 'avalia')
     LIMIT 1;
  END IF;

  -- b) Estrelas sem citação: nunca é opção de menu, então outro chamado aberto não impede.
  IF v_at IS NULL AND v_explicita THEN
    SELECT a.id INTO v_at FROM public.atendimentos a LEFT JOIN public.kanban_etapas e ON e.id = a.kanban_etapa_id
     WHERE a.pessoas_id = ANY(v_pessoas) AND a.empresa_id = v_inst.empresa_id
       AND public.atendimento_esta_encerrado(to_jsonb(a), to_jsonb(e))
       AND coalesce(a.encerrado_em, a.updated_at, a.created_at) > now() - interval '30 days'
     ORDER BY coalesce(a.encerrado_em, a.updated_at, a.created_at) DESC LIMIT 1;
  END IF;

  -- c) Número solto: números de menus não são avaliações enquanto houver atendimento aberto.
  IF v_at IS NULL AND NOT v_explicita THEN
    SELECT a.id INTO v_at FROM public.atendimentos a LEFT JOIN public.kanban_etapas e ON e.id = a.kanban_etapa_id
     WHERE a.pessoas_id = ANY(v_pessoas) AND a.empresa_id = v_inst.empresa_id
       AND public.atendimento_esta_encerrado(to_jsonb(a), to_jsonb(e))
       AND coalesce(a.updated_at, a.created_at) > now() - interval '48 hours'
       AND NOT EXISTS (SELECT 1 FROM public.atendimentos ab LEFT JOIN public.kanban_etapas eb ON eb.id = ab.kanban_etapa_id
         WHERE ab.pessoas_id = ANY(v_pessoas) AND ab.empresa_id = v_inst.empresa_id
           AND NOT public.atendimento_esta_encerrado(to_jsonb(ab), to_jsonb(eb)))
     ORDER BY coalesce(a.updated_at, a.created_at) DESC LIMIT 1;
  END IF;

  IF v_at IS NULL THEN
    -- Estrelas sem protocolo encontrado: devolve os dados para o agradecimento, sem gravar nota.
    RETURN jsonb_build_object('avaliado', false) || CASE WHEN v_explicita THEN v_envio ELSE '{}'::jsonb END;
  END IF;

  INSERT INTO public.atendimentos_mensagem(atendimento_id, mensagem, tipo_midia, remetente_tipo, empresa_id, instancia_id, externo_id)
  VALUES (v_at, left(coalesce(p_texto,''), 4000), 'texto', 'cliente', v_inst.empresa_id, v_inst.id, p_externo);
  UPDATE public.atendimentos SET nota = p_nota WHERE id = v_at;

  INSERT INTO public.atendimentos_mensagem(atendimento_id, mensagem, tipo_midia, remetente_tipo, empresa_id, instancia_id)
  VALUES (v_at, v_msg, 'texto', 'robo', v_inst.empresa_id, v_inst.id) RETURNING id INTO v_mid;

  RETURN jsonb_build_object('avaliado', true, 'atendimento_id', v_at, 'mensagem_id', v_mid) || v_envio;
END $$;

REVOKE ALL ON FUNCTION public.csat_webhook_avaliar_v2(text, text, integer, text, text, text, boolean) FROM public;
GRANT EXECUTE ON FUNCTION public.csat_webhook_avaliar_v2(text, text, integer, text, text, text, boolean) TO anon, authenticated, service_role;

-- 2) Portal do cliente: protocolos encerrados do telefone, com a nota (nula = aguardando avaliação).
CREATE OR REPLACE FUNCTION public.portal_avaliacoes(p_telefone text)
RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(json_agg(json_build_object('id', x.id, 'protocolo', x.protocolo, 'nota', x.nota, 'encerrado_em', x.quando)
                           ORDER BY x.quando DESC NULLS LAST), '[]'::json)
  FROM (
    SELECT a.id, a.protocolo, a.nota, coalesce(a.encerrado_em, a.updated_at, a.created_at) AS quando
    FROM public.atendimentos a
    JOIN public.pessoas p ON p.id = a.pessoas_id
    LEFT JOIN public.kanban_etapas e ON e.id = a.kanban_etapa_id
    WHERE length(public.portal_tel(p_telefone)) >= 10
      AND public.portal_tel(p.telefone) = public.portal_tel(p_telefone)
      AND public.atendimento_esta_encerrado(to_jsonb(a), to_jsonb(e))
    ORDER BY coalesce(a.encerrado_em, a.updated_at, a.created_at) DESC NULLS LAST
    LIMIT 200
  ) x
$$;

-- O Portal só avalia protocolo encerrado e ainda sem nota: nunca troca uma avaliação já feita.
CREATE OR REPLACE FUNCTION public.portal_avaliar(p_telefone text, p_atendimento uuid, p_nota integer)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_at public.atendimentos%ROWTYPE;
  v_rotulos constant text[] := ARRAY['1 ⭐ Ruim', '2 ⭐⭐ Regular', '3 ⭐⭐⭐ Bom', '4 ⭐⭐⭐⭐ Muito bom', '5 ⭐⭐⭐⭐⭐ Excelente'];
BEGIN
  IF p_nota IS NULL OR p_nota NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'Escolha uma nota de 1 a 5.'; END IF;
  IF length(public.portal_tel(p_telefone)) < 10 THEN RAISE EXCEPTION 'Telefone inválido.'; END IF;
  SELECT a.* INTO v_at FROM public.atendimentos a
    JOIN public.pessoas p ON p.id = a.pessoas_id
    LEFT JOIN public.kanban_etapas e ON e.id = a.kanban_etapa_id
   WHERE a.id = p_atendimento
     AND public.portal_tel(p.telefone) = public.portal_tel(p_telefone)
     AND public.atendimento_esta_encerrado(to_jsonb(a), to_jsonb(e))
   FOR UPDATE OF a;
  IF NOT FOUND THEN RAISE EXCEPTION 'Protocolo não encontrado ou ainda em andamento.'; END IF;
  IF v_at.nota IS NOT NULL THEN RETURN json_build_object('ok', false, 'motivo', 'ja_avaliado', 'nota', v_at.nota); END IF;

  UPDATE public.atendimentos SET nota = p_nota WHERE id = v_at.id;
  INSERT INTO public.atendimentos_mensagem(atendimento_id, mensagem, tipo_midia, remetente_tipo, empresa_id, instancia_id)
  VALUES (v_at.id, v_rotulos[p_nota] || ' — avaliação enviada pelo Portal do cliente', 'texto', 'cliente', v_at.empresa_id, v_at.instancia_id);
  RETURN json_build_object('ok', true, 'nota', p_nota);
END $$;

REVOKE ALL ON FUNCTION public.portal_avaliacoes(text) FROM public;
REVOKE ALL ON FUNCTION public.portal_avaliar(text, uuid, integer) FROM public;
GRANT EXECUTE ON FUNCTION public.portal_avaliacoes(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_avaliar(text, uuid, integer) TO anon, authenticated;
COMMIT;
NOTIFY pgrst, 'reload schema';
