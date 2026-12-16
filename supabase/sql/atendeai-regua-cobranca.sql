-- =====================================================================
-- Atende.ai — Régua de cobrança, e-mail, nota fiscal e auditoria de leitura
-- Rode no SQL Editor. Idempotente.
-- =====================================================================
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Empresa do usuário logado
CREATE OR REPLACE FUNCTION public.cobranca_minha_empresa() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT empresa_id FROM public.usuarios WHERE id = auth.uid() OR email = auth.email() LIMIT 1
$$;
GRANT EXECUTE ON FUNCTION public.cobranca_minha_empresa() TO authenticated;

-- 1) Configuração da régua (uma por empresa) — dados não sensíveis
CREATE TABLE IF NOT EXISTS public.cobranca_regua (
  empresa_id        uuid PRIMARY KEY,
  ativo             boolean NOT NULL DEFAULT false,
  canais            text[]  NOT NULL DEFAULT ARRAY['whatsapp','email'],
  hora_disparo      int     NOT NULL DEFAULT 9 CHECK (hora_disparo BETWEEN 0 AND 23),
  dias_semana       int[]   NOT NULL DEFAULT ARRAY[1,2,3,4,5],          -- 0=dom ... 6=sáb
  etapas            jsonb   NOT NULL DEFAULT '[{"dias":-5,"canais":["email"],"ativo":true},{"dias":-2,"canais":["whatsapp","email"],"ativo":true},{"dias":0,"canais":["whatsapp","email"],"ativo":true},{"dias":3,"canais":["whatsapp","email"],"ativo":true},{"dias":7,"canais":["whatsapp"],"ativo":true}]'::jsonb,
  boleto_modo       text    NOT NULL DEFAULT 'nao' CHECK (boleto_modo IN ('nao','dias_antes','dia_mes')),
  boleto_dias_antes int     NOT NULL DEFAULT 5,
  boleto_dia_mes    int     NOT NULL DEFAULT 1 CHECK (boleto_dia_mes BETWEEN 1 AND 28),
  nota_modo         text    NOT NULL DEFAULT 'nao' CHECK (nota_modo IN ('nao','emissao','pagamento')),
  modelo_whatsapp   text,
  modelo_email_assunto text,
  link_base         text    NOT NULL DEFAULT 'https://pwa-engage.lovable.app',
  -- e-mail
  email_modo        text    NOT NULL DEFAULT 'sistema' CHECK (email_modo IN ('sistema','proprio')),
  smtp_host         text,
  smtp_porta        int     DEFAULT 465,
  smtp_usuario      text,
  remetente_nome    text,
  remetente_email   text,
  responder_para    text,
  -- nota fiscal (Focus NFe)
  fiscal_provedor   text    NOT NULL DEFAULT 'focusnfe',
  fiscal_ambiente   text    NOT NULL DEFAULT 'homologacao' CHECK (fiscal_ambiente IN ('homologacao','producao')),
  fiscal_tipo       text    NOT NULL DEFAULT 'nfse' CHECK (fiscal_tipo IN ('nfse','nfe')),
  fiscal_config     jsonb   NOT NULL DEFAULT '{}'::jsonb, -- inscricao_municipal, codigo_municipio, item_lista_servico, aliquota, codigo_tributario_municipio
  ultima_execucao   date,
  atualizado_em     timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.cobranca_regua TO authenticated;
GRANT ALL ON public.cobranca_regua TO service_role;
ALTER TABLE public.cobranca_regua ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cobranca_regua_empresa ON public.cobranca_regua;
CREATE POLICY cobranca_regua_empresa ON public.cobranca_regua FOR ALL TO authenticated
  USING (empresa_id = public.cobranca_minha_empresa()) WITH CHECK (empresa_id = public.cobranca_minha_empresa());

-- 2) Segredos (senha SMTP, token Focus) — o navegador NUNCA lê
CREATE TABLE IF NOT EXISTS public.cobranca_segredos (
  empresa_id   uuid PRIMARY KEY,
  smtp_senha   text,
  fiscal_token text,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.cobranca_segredos FROM anon, authenticated;
GRANT ALL ON public.cobranca_segredos TO service_role;
ALTER TABLE public.cobranca_segredos ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.cobranca_salvar_segredos(p_smtp_senha text, p_fiscal_token text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_emp uuid := public.cobranca_minha_empresa();
BEGIN
  IF v_emp IS NULL THEN RAISE EXCEPTION 'Empresa não encontrada'; END IF;
  INSERT INTO public.cobranca_segredos AS s (empresa_id, smtp_senha, fiscal_token)
  VALUES (v_emp, NULLIF(p_smtp_senha,''), NULLIF(p_fiscal_token,''))
  ON CONFLICT (empresa_id) DO UPDATE SET
    smtp_senha   = COALESCE(NULLIF(p_smtp_senha,''), s.smtp_senha),
    fiscal_token = COALESCE(NULLIF(p_fiscal_token,''), s.fiscal_token),
    atualizado_em = now();
END $$;
CREATE OR REPLACE FUNCTION public.cobranca_segredos_resumo()
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('tem_smtp', smtp_senha IS NOT NULL, 'tem_fiscal', fiscal_token IS NOT NULL)
  FROM public.cobranca_segredos WHERE empresa_id = public.cobranca_minha_empresa()
$$;
REVOKE ALL ON FUNCTION public.cobranca_salvar_segredos(text,text) FROM anon;
GRANT EXECUTE ON FUNCTION public.cobranca_salvar_segredos(text,text), public.cobranca_segredos_resumo() TO authenticated;

-- 3) Envios (um por título + etapa + canal) com token de rastreio
CREATE TABLE IF NOT EXISTS public.cobranca_envios (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id  uuid NOT NULL,
  titulo_id   uuid NOT NULL REFERENCES public.financeiro_titulos(id) ON DELETE CASCADE,
  etapa_dias  int  NOT NULL,
  canal       text NOT NULL CHECK (canal IN ('whatsapp','email')),
  destino     text,
  status      text NOT NULL DEFAULT 'enviado' CHECK (status IN ('enviado','falhou','aberto')),
  erro        text,
  token       uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  enviado_em  timestamptz NOT NULL DEFAULT now(),
  aberto_em   timestamptz,
  aberturas   int NOT NULL DEFAULT 0,
  UNIQUE (titulo_id, etapa_dias, canal)
);
CREATE INDEX IF NOT EXISTS idx_cobranca_envios_emp ON public.cobranca_envios(empresa_id, enviado_em DESC);
GRANT SELECT ON public.cobranca_envios TO authenticated;
GRANT ALL ON public.cobranca_envios TO service_role;
ALTER TABLE public.cobranca_envios ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cobranca_envios_empresa ON public.cobranca_envios;
CREATE POLICY cobranca_envios_empresa ON public.cobranca_envios FOR SELECT TO authenticated
  USING (empresa_id = public.cobranca_minha_empresa());

-- 4) Auditoria de leitura (imutável)
CREATE TABLE IF NOT EXISTS public.cobranca_leituras (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  envio_id   uuid NOT NULL REFERENCES public.cobranca_envios(id) ON DELETE CASCADE,
  empresa_id uuid NOT NULL,
  documento  text NOT NULL CHECK (documento IN ('email','fatura','boleto','nota')),
  ip         text,
  agente     text,
  lido_em    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cobranca_leituras_envio ON public.cobranca_leituras(envio_id);
GRANT SELECT ON public.cobranca_leituras TO authenticated;
GRANT ALL ON public.cobranca_leituras TO service_role;
ALTER TABLE public.cobranca_leituras ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cobranca_leituras_empresa ON public.cobranca_leituras;
CREATE POLICY cobranca_leituras_empresa ON public.cobranca_leituras FOR SELECT TO authenticated
  USING (empresa_id = public.cobranca_minha_empresa());

-- 5) Nota fiscal no título + preferência do cliente
ALTER TABLE public.financeiro_titulos
  ADD COLUMN IF NOT EXISTS nota_ref      text,
  ADD COLUMN IF NOT EXISTS nota_status   text,
  ADD COLUMN IF NOT EXISTS nota_numero   text,
  ADD COLUMN IF NOT EXISTS nota_pdf_url  text,
  ADD COLUMN IF NOT EXISTS nota_xml_url  text,
  ADD COLUMN IF NOT EXISTS nota_erro     text,
  ADD COLUMN IF NOT EXISTS nota_emitida_em timestamptz;
ALTER TABLE public.parceiros
  ADD COLUMN IF NOT EXISTS cobranca_canais text CHECK (cobranca_canais IN ('whatsapp','email','ambos','nenhum'));

-- 6) Agendamento: o motor roda de hora em hora e cada empresa dispara no horário escolhido.
--    Troque SUA_SENHA_DO_MOTOR pela mesma senha cadastrada no segredo COBRANCA_CRON_TOKEN da função.
--    Troque SEU_PROJETO pelo identificador do seu projeto Supabase.
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;
SELECT cron.unschedule('cobranca-regua') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cobranca-regua');
SELECT cron.schedule('cobranca-regua', '0 * * * *', $$
  SELECT net.http_post(
    url := 'https://SEU_PROJETO.supabase.co/functions/v1/cobranca-regua',
    headers := '{"Content-Type":"application/json","x-cron-token":"SUA_SENHA_DO_MOTOR"}'::jsonb,
    body := '{"acao":"cron"}'::jsonb);
$$);
