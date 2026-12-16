-- Atende.ai — Canais de disparo de e-mail por empresa (ex.: Sistema/no-reply, Comercial, Compras).
-- Cada canal tem seu próprio SMTP e remetente. Ao enviar, o sistema pergunta de qual canal disparar.
-- Finalidades: sistema (login, testes, cobrança), comercial (Ofertas, SDR), compras, financeiro.
-- Rode no SQL Editor depois de "atendeai-email-empresa.sql". Pode rodar mais de uma vez.
BEGIN;

CREATE TABLE IF NOT EXISTS public.empresas_email_canais (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id      uuid NOT NULL,
  nome            text NOT NULL,
  finalidades     text[] NOT NULL DEFAULT '{}',
  padrao          boolean NOT NULL DEFAULT false,
  ativo           boolean NOT NULL DEFAULT true,
  email_modo      text NOT NULL DEFAULT 'proprio' CHECK (email_modo IN ('proprio','sistema')),
  smtp_host       text,
  smtp_porta      int  NOT NULL DEFAULT 465,
  smtp_usuario    text,
  remetente_nome  text,
  remetente_email text,
  responder_para  text,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS empresas_email_canais_empresa ON public.empresas_email_canais (empresa_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.empresas_email_canais TO authenticated;
GRANT ALL ON public.empresas_email_canais TO service_role;
ALTER TABLE public.empresas_email_canais ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS empresas_email_canais_acesso ON public.empresas_email_canais;
CREATE POLICY empresas_email_canais_acesso ON public.empresas_email_canais FOR ALL TO authenticated
  USING (public.app_is_master() OR empresa_id::text = public.app_usuario_empresa_id()::text)
  WITH CHECK (public.app_is_master() OR empresa_id::text = public.app_usuario_empresa_id()::text);

-- Senha de cada canal — o navegador NUNCA lê esta tabela
CREATE TABLE IF NOT EXISTS public.empresas_email_canais_segredos (
  canal_id      uuid PRIMARY KEY REFERENCES public.empresas_email_canais(id) ON DELETE CASCADE,
  smtp_senha    text,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.empresas_email_canais_segredos FROM anon, authenticated;
GRANT ALL ON public.empresas_email_canais_segredos TO service_role;
ALTER TABLE public.empresas_email_canais_segredos ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.email_canal_salvar_senha(p_canal_id uuid, p_senha text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_emp uuid;
BEGIN
  SELECT empresa_id INTO v_emp FROM public.empresas_email_canais WHERE id = p_canal_id;
  IF v_emp IS NULL OR NOT (public.app_is_master() OR v_emp::text = public.app_usuario_empresa_id()::text) THEN
    RAISE EXCEPTION 'Sem permissão para este canal';
  END IF;
  IF NULLIF(p_senha,'') IS NULL THEN RETURN; END IF;
  INSERT INTO public.empresas_email_canais_segredos (canal_id, smtp_senha) VALUES (p_canal_id, p_senha)
  ON CONFLICT (canal_id) DO UPDATE SET smtp_senha = EXCLUDED.smtp_senha, atualizado_em = now();
END $$;

CREATE OR REPLACE FUNCTION public.email_canais_com_senha(p_empresa_id uuid)
RETURNS SETOF uuid LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT s.canal_id FROM public.empresas_email_canais_segredos s
  JOIN public.empresas_email_canais c ON c.id = s.canal_id
  WHERE c.empresa_id = p_empresa_id AND s.smtp_senha IS NOT NULL
    AND (public.app_is_master() OR p_empresa_id::text = public.app_usuario_empresa_id()::text)
$$;
REVOKE ALL ON FUNCTION public.email_canal_salvar_senha(uuid,text), public.email_canais_com_senha(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.email_canal_salvar_senha(uuid,text), public.email_canais_com_senha(uuid) TO authenticated;

-- Migra a configuração geral atual como canal "Sistema" (padrão), com a mesma senha
INSERT INTO public.empresas_email_canais (empresa_id, nome, finalidades, padrao, email_modo, smtp_host, smtp_porta, smtp_usuario, remetente_nome, remetente_email, responder_para)
SELECT c.empresa_id, 'Sistema', ARRAY['sistema','financeiro'], true, c.email_modo, c.smtp_host, c.smtp_porta, c.smtp_usuario, c.remetente_nome, c.remetente_email, c.responder_para
FROM public.empresas_email_config c
WHERE NOT EXISTS (SELECT 1 FROM public.empresas_email_canais x WHERE x.empresa_id = c.empresa_id);

INSERT INTO public.empresas_email_canais_segredos (canal_id, smtp_senha)
SELECT k.id, s.smtp_senha FROM public.empresas_email_canais k
JOIN public.empresas_email_segredos s ON s.empresa_id = k.empresa_id
WHERE k.nome = 'Sistema' AND s.smtp_senha IS NOT NULL
ON CONFLICT (canal_id) DO NOTHING;

COMMIT;
