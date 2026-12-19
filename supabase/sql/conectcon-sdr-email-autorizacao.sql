-- Execute após conectcon-perfil-gestor-financeiro-sdr-v2.sql e antes de publicar cobranca-regua v24.
-- Só autoriza leitura: não envia mensagens, não altera leads nem agendas automáticas.
BEGIN;
CREATE OR REPLACE FUNCTION public.sdr_email_contexto(p_lead uuid, p_empresa uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE resultado jsonb;
BEGIN
 IF auth.uid() IS NULL OR p_empresa IS NULL THEN RAISE EXCEPTION 'Sessão ou empresa inválida.' USING ERRCODE='42501'; END IF;
 IF NOT (public.app_is_master() OR p_empresa::text=public.app_usuario_empresa_id()::text) THEN
   RAISE EXCEPTION 'Empresa não autorizada.' USING ERRCODE='42501';
 END IF;
 SELECT to_jsonb(l) INTO resultado FROM public.sdr_leads l
 WHERE l.id=p_lead AND l.empresa_id=p_empresa
 AND (public.app_ve_tudo() OR l.responsavel_id=public.app_meu_usuario_id());
 RETURN resultado;
END $$;
REVOKE ALL ON FUNCTION public.sdr_email_contexto(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sdr_email_contexto(uuid,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
