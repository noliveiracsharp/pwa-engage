-- Atende.ai — Bloco "Executar outro fluxo"
-- Execute no SQL Editor (depois de atendeai-fluxos-motor_v3.sql). Não altera dados.
BEGIN;
CREATE OR REPLACE FUNCTION public.fluxo_webhook_subfluxo(p_token text, p_fluxo uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_inst public.empresas_instancias%ROWTYPE; v_f public.fluxos_atendimento%ROWTYPE;
BEGIN
  SELECT * INTO v_inst FROM public.empresas_instancias WHERE webhook_token = p_token AND length(p_token) >= 20;
  IF NOT FOUND THEN RAISE EXCEPTION 'Instância não encontrada'; END IF;
  SELECT * INTO v_f FROM public.fluxos_atendimento WHERE id = p_fluxo AND empresa_id = v_inst.empresa_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', v_f.id, 'nos', v_f.nos, 'conexoes', v_f.conexoes);
END $$;
GRANT EXECUTE ON FUNCTION public.fluxo_webhook_subfluxo(text, uuid) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
