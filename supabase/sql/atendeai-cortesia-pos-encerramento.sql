-- Atende.ai — Cortesia após encerramento
-- "Igualmente", "obrigado", "tchau" enviados até 30 min após encerrar o chamado
-- ficam registrados no chamado encerrado e NÃO abrem novo atendimento nem o robô.
CREATE OR REPLACE FUNCTION public.atendimento_cortesia_pos_encerramento(
  p_token text, p_telefone text, p_texto text, p_externo text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_inst public.empresas_instancias%ROWTYPE; v_fone text; v_at uuid; v_fechado boolean;
BEGIN
  IF length(coalesce(p_token,'')) < 20 THEN RETURN false; END IF;
  SELECT * INTO v_inst FROM public.empresas_instancias WHERE webhook_token = p_token;
  IF NOT FOUND THEN RETURN false; END IF;
  v_fone := regexp_replace(coalesce(p_telefone,''),'\D','','g');
  IF length(v_fone) < 8 THEN RETURN false; END IF;
  IF p_externo IS NOT NULL AND EXISTS (SELECT 1 FROM public.atendimentos_mensagem WHERE externo_id = p_externo) THEN RETURN true; END IF;

  -- Último atendimento deste telefone na empresa
  SELECT a.id,
         EXISTS (SELECT 1 FROM public.kanban_etapas e
                  WHERE e.id = coalesce(to_jsonb(a)->>'kanban_etapa_id', to_jsonb(a)->>'kanban_etapas_id')::uuid
                    AND (coalesce((to_jsonb(e)->>'is_default_encerrado')::boolean,false)
                      OR lower(coalesce(to_jsonb(e)->>'descricao','') || ' ' || coalesce(to_jsonb(e)->>'nome','')) ~ '(encerrad|finalizad|conclu|fechad|resolvid)'))
    INTO v_at, v_fechado
    FROM public.atendimentos a
    JOIN public.pessoas p ON p.id = coalesce(to_jsonb(a)->>'pessoas_id', to_jsonb(a)->>'pessoa_id')::uuid
   WHERE a.empresa_id = v_inst.empresa_id
     AND EXISTS (SELECT 1 FROM unnest(ARRAY[to_jsonb(p)->>'telefone', to_jsonb(p)->>'celular', to_jsonb(p)->>'whatsapp']) f(v)
                  WHERE length(regexp_replace(coalesce(f.v,''),'\D','','g')) >= 8
                    AND right(regexp_replace(f.v,'\D','','g'), 10) = right(v_fone, 10))
   ORDER BY coalesce(a.updated_at, a.created_at) DESC LIMIT 1;

  IF v_at IS NULL OR NOT v_fechado THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.atendimentos x WHERE x.id = v_at
                  AND coalesce(x.updated_at, x.created_at) > now() - interval '30 minutes') THEN RETURN false; END IF;

  INSERT INTO public.atendimentos_mensagem(atendimento_id, mensagem, tipo_midia, remetente_tipo, empresa_id, instancia_id, externo_id)
  VALUES (v_at, left(coalesce(p_texto,''), 4000), 'texto', 'cliente', v_inst.empresa_id, v_inst.id, p_externo);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.atendimento_cortesia_pos_encerramento(text, text, text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.atendimento_cortesia_pos_encerramento(text, text, text, text) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
