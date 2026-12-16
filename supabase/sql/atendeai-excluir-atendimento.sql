-- Atende.ai: exclusão completa de atendimento (respeita can_delete do perfil e a empresa)
CREATE OR REPLACE FUNCTION public.excluir_atendimento(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_emp uuid; v_t text;
BEGIN
  SELECT empresa_id INTO v_emp FROM public.atendimentos WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Atendimento não encontrado'; END IF;
  IF NOT (v_emp = ANY (public.app_empresas_leitura())) THEN
    RAISE EXCEPTION 'Sem acesso a este atendimento';
  END IF;
  -- Permissão: Master (sem linhas restritas) ou perfil com can_delete em /atendimentos
  IF NOT public.app_is_master() AND NOT EXISTS (
    SELECT 1 FROM public.vw_menu_usuario_perfil v
      JOIN public.usuarios u ON u.perfil_id::text = v.perfil_id::text
     WHERE v.path = '/atendimentos' AND v.can_delete = true
       AND (u.id::text = auth.uid()::text OR to_jsonb(u)->>'auth_user_id' = auth.uid()::text OR to_jsonb(u)->>'user_id' = auth.uid()::text)
  ) THEN
    RAISE EXCEPTION 'Seu perfil não pode excluir atendimentos';
  END IF;
  -- Apaga todas as tabelas filhas que tenham atendimento_id
  FOR v_t IN
    SELECT c.table_name FROM information_schema.columns c
      JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
     WHERE c.table_schema = 'public' AND c.column_name = 'atendimento_id' AND c.table_name <> 'atendimentos'
  LOOP
    EXECUTE format('DELETE FROM public.%I WHERE atendimento_id = $1', v_t) USING p_id;
  END LOOP;
  DELETE FROM public.atendimentos WHERE id = p_id;
END $$;
GRANT EXECUTE ON FUNCTION public.excluir_atendimento(uuid) TO authenticated;
