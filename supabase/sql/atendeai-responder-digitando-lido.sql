-- Atende.ai — Responder citando, "digitando..." e confirmação de leitura (✓✓ azul)
-- Rode no SQL Editor do Supabase. Pode rodar mais de uma vez.

-- 1) Colunas novas
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS citacao jsonb;
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS message_id_zapi text;
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS status_envio text;
CREATE INDEX IF NOT EXISTS atendimentos_mensagem_zapi_idx ON public.atendimentos_mensagem (message_id_zapi);
ALTER TABLE public.chat_interno_mensagens ADD COLUMN IF NOT EXISTS citacao jsonb;
ALTER TABLE public.empresas_instancias ADD COLUMN IF NOT EXISTS perfil_nome text;
ALTER TABLE public.empresas_instancias ADD COLUMN IF NOT EXISTS perfil_recado text;
ALTER TABLE public.empresas_instancias ADD COLUMN IF NOT EXISTS perfil_foto text;

-- 2) Status vindo da Z-API: nunca volta (lido não vira entregue).
CREATE OR REPLACE FUNCTION public.zapi_webhook_status(p_token text, p_ids text[], p_status text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_inst uuid; v_n integer;
BEGIN
  IF p_status NOT IN ('enviado','entregue','lido') THEN RETURN 0; END IF;
  SELECT id INTO v_inst FROM public.empresas_instancias WHERE webhook_token = p_token;
  IF v_inst IS NULL THEN RETURN 0; END IF;
  UPDATE public.atendimentos_mensagem m SET status_envio = p_status
   WHERE m.message_id_zapi = ANY(p_ids) AND m.instancia_id = v_inst
     AND (CASE coalesce(m.status_envio,'') WHEN 'lido' THEN 3 WHEN 'entregue' THEN 2 WHEN 'enviado' THEN 1 ELSE 0 END)
       < (CASE p_status WHEN 'lido' THEN 3 WHEN 'entregue' THEN 2 ELSE 1 END);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;

-- 3) Cliente digitando: devolve o atendimento aberto desse telefone na instância.
CREATE OR REPLACE FUNCTION public.zapi_webhook_presenca(p_token text, p_telefone text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_inst public.empresas_instancias%ROWTYPE; v_fone text := regexp_replace(coalesce(p_telefone,''), '\D', '', 'g'); v_at uuid;
BEGIN
  SELECT * INTO v_inst FROM public.empresas_instancias WHERE webhook_token = p_token;
  IF v_inst.id IS NULL OR length(v_fone) < 10 THEN RETURN NULL; END IF;
  SELECT a.id INTO v_at FROM public.atendimentos a
    JOIN public.pessoas p ON p.id = a.pessoas_id
   WHERE a.instancia_id = v_inst.id AND p.empresa_id = v_inst.empresa_id
     AND right(regexp_replace(coalesce(p.telefone,''), '\D', '', 'g'), 10) = right(v_fone, 10)
   ORDER BY coalesce(to_jsonb(a)->>'created_at', to_jsonb(a)->>'criado_em') DESC NULLS LAST LIMIT 1;
  RETURN v_at;
END $$;

-- 4) Mensagens do robô: guarda o ID da Z-API para receber os tracinhos.
CREATE OR REPLACE FUNCTION public.zapi_webhook_vincular(p_token text, p_mensagem uuid, p_zapi text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.atendimentos_mensagem m SET message_id_zapi = left(p_zapi, 200)
   WHERE m.id = p_mensagem AND m.instancia_id = (SELECT id FROM public.empresas_instancias WHERE webhook_token = p_token);
END $$;

REVOKE ALL ON FUNCTION public.zapi_webhook_status(text, text[], text) FROM public;
REVOKE ALL ON FUNCTION public.zapi_webhook_presenca(text, text) FROM public;
REVOKE ALL ON FUNCTION public.zapi_webhook_vincular(text, uuid, text) FROM public;
GRANT EXECUTE ON FUNCTION public.zapi_webhook_status(text, text[], text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zapi_webhook_presenca(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zapi_webhook_vincular(text, uuid, text) TO anon, authenticated;
