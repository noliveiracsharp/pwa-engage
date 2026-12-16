-- Atende.ai — Provedor de e-mail (SMTP) centralizado no cadastro da Empresa.
-- Tira a configuração do Financeiro (régua de cobrança) e passa para Empresas → aba "E-mail".
-- Vale para: recuperação de senha do login, Ofertas, cobranças, SDR e avisos.
-- Rode no SQL Editor. Pode rodar mais de uma vez sem duplicar nada.
BEGIN;

-- 1) Configuração pública (sem senha) por empresa
CREATE TABLE IF NOT EXISTS public.empresas_email_config (
  empresa_id      uuid PRIMARY KEY,
  email_modo      text NOT NULL DEFAULT 'proprio' CHECK (email_modo IN ('proprio','sistema')),
  smtp_host       text,
  smtp_porta      int  NOT NULL DEFAULT 465,
  smtp_usuario    text,
  remetente_nome  text,
  remetente_email text,
  responder_para  text,
  atualizado_em   timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.empresas_email_config TO authenticated;
GRANT ALL ON public.empresas_email_config TO service_role;
ALTER TABLE public.empresas_email_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS empresas_email_config_acesso ON public.empresas_email_config;
CREATE POLICY empresas_email_config_acesso ON public.empresas_email_config FOR ALL TO authenticated
  USING (public.app_is_master() OR empresa_id::text = public.app_usuario_empresa_id()::text)
  WITH CHECK (public.app_is_master() OR empresa_id::text = public.app_usuario_empresa_id()::text);

-- 2) Senha do SMTP — o navegador NUNCA lê esta tabela
CREATE TABLE IF NOT EXISTS public.empresas_email_segredos (
  empresa_id    uuid PRIMARY KEY,
  smtp_senha    text,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.empresas_email_segredos FROM anon, authenticated;
GRANT ALL ON public.empresas_email_segredos TO service_role;
ALTER TABLE public.empresas_email_segredos ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.empresa_email_salvar_senha(p_empresa_id uuid, p_senha text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.app_is_master() OR p_empresa_id::text = public.app_usuario_empresa_id()::text) THEN
    RAISE EXCEPTION 'Sem permissão para esta empresa';
  END IF;
  IF NULLIF(p_senha,'') IS NULL THEN RETURN; END IF;
  INSERT INTO public.empresas_email_segredos AS s (empresa_id, smtp_senha) VALUES (p_empresa_id, p_senha)
  ON CONFLICT (empresa_id) DO UPDATE SET smtp_senha = EXCLUDED.smtp_senha, atualizado_em = now();
END $$;

CREATE OR REPLACE FUNCTION public.empresa_email_tem_senha(p_empresa_id uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT (public.app_is_master() OR p_empresa_id::text = public.app_usuario_empresa_id()::text)
     AND EXISTS (SELECT 1 FROM public.empresas_email_segredos WHERE empresa_id = p_empresa_id AND smtp_senha IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION public.empresa_email_salvar_senha(uuid,text), public.empresa_email_tem_senha(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.empresa_email_salvar_senha(uuid,text), public.empresa_email_tem_senha(uuid) TO authenticated;

-- 3) Migra o que já estava configurado no Financeiro (régua de cobrança)
DO $$
BEGIN
  IF to_regclass('public.cobranca_regua') IS NOT NULL THEN
    INSERT INTO public.empresas_email_config (empresa_id, email_modo, smtp_host, smtp_porta, smtp_usuario, remetente_nome, remetente_email, responder_para)
    SELECT r.empresa_id, COALESCE(r.email_modo,'proprio'), NULLIF(r.smtp_host,''), COALESCE(r.smtp_porta,465), NULLIF(r.smtp_usuario,''),
           NULLIF(r.remetente_nome,''), NULLIF(r.remetente_email,''), NULLIF(r.responder_para,'')
    FROM public.cobranca_regua r
    WHERE NULLIF(r.smtp_host,'') IS NOT NULL OR NULLIF(r.remetente_email,'') IS NOT NULL
    ON CONFLICT (empresa_id) DO NOTHING;
  END IF;
  IF to_regclass('public.cobranca_segredos') IS NOT NULL THEN
    INSERT INTO public.empresas_email_segredos (empresa_id, smtp_senha)
    SELECT s.empresa_id, s.smtp_senha FROM public.cobranca_segredos s WHERE s.smtp_senha IS NOT NULL
    ON CONFLICT (empresa_id) DO NOTHING;
  END IF;
END $$;

-- 4) Recuperação de senha pelo sistema: controle de tentativas (anti-abuso)
CREATE TABLE IF NOT EXISTS public.auth_recuperacao_log (
  id        bigserial PRIMARY KEY,
  email     text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_recuperacao_log_email ON public.auth_recuperacao_log (lower(email), criado_em);
REVOKE ALL ON public.auth_recuperacao_log FROM anon, authenticated;
GRANT ALL ON public.auth_recuperacao_log TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.auth_recuperacao_log_id_seq TO service_role;
ALTER TABLE public.auth_recuperacao_log ENABLE ROW LEVEL SECURITY;

-- 5) Subfunção "E-mail" dentro de Empresas, herdando as permissões atuais de /empresas
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'E-mail', '/empresas/email', 'mail', false, 8, true, p.id
FROM public.funcoes p
WHERE p.path = '/empresas' AND p.funcoes_pai_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = '/empresas/email')
LIMIT 1;

INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
SELECT m.perfil_id, f.id, m.can_read, m.can_create, m.can_update, m.can_delete
FROM public.menu m
JOIN public.funcoes p ON p.id = m.funcoes_id AND p.path = '/empresas' AND p.funcoes_pai_id IS NULL
JOIN public.funcoes f ON f.path = '/empresas/email'
WHERE NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = f.id);

COMMIT;
