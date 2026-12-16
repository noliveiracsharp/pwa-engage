-- Atende.ai — foto do contato vinda do WhatsApp
ALTER TABLE public.pessoas ADD COLUMN IF NOT EXISTS foto text;

CREATE OR REPLACE FUNCTION public.fluxo_webhook_foto(p_token text, p_atendimento uuid, p_foto text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_emp uuid; v_pessoa uuid;
BEGIN
  IF coalesce(p_foto,'') !~ '^https?://' THEN RETURN; END IF;
  SELECT empresa_id INTO v_emp FROM public.empresas_instancias WHERE webhook_token = p_token AND length(p_token) >= 20;
  IF v_emp IS NULL THEN RETURN; END IF;
  SELECT (to_jsonb(a)->>'pessoas_id')::uuid INTO v_pessoa FROM public.atendimentos a WHERE a.id = p_atendimento AND a.empresa_id = v_emp;
  IF v_pessoa IS NULL THEN RETURN; END IF;
  UPDATE public.pessoas SET foto = left(p_foto, 2000) WHERE id = v_pessoa AND foto IS DISTINCT FROM left(p_foto, 2000);
END $$;
GRANT EXECUTE ON FUNCTION public.fluxo_webhook_foto(text, uuid, text) TO anon, authenticated;
