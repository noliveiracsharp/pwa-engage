-- Atalhos personalizados (#comercial etc.) configurados nos blocos "Mover no Kanban" de QUALQUER fluxo da empresa.
BEGIN;
CREATE OR REPLACE FUNCTION public.fluxo_webhook_fluxos(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_inst public.empresas_instancias%ROWTYPE;
BEGIN
  SELECT * INTO v_inst FROM public.empresas_instancias WHERE webhook_token = p_token AND length(p_token) >= 20;
  IF NOT FOUND THEN RAISE EXCEPTION 'Instância não encontrada'; END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', f.id, 'nos', f.nos, 'conexoes', f.conexoes, 'ativo', to_jsonb(f)->'ativo'))
    FROM public.fluxos_atendimento f WHERE f.empresa_id = v_inst.empresa_id
  ), '[]'::jsonb);
END $$;
GRANT EXECUTE ON FUNCTION public.fluxo_webhook_fluxos(text) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
