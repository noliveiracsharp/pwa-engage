-- =====================================================================
-- Atende.ai — Integração bancária genérica (Provider/Adapter)
-- Rode no SQL Editor. Idempotente.
-- =====================================================================

-- 1) Conta bancária: dados NÃO sensíveis da integração (visíveis na tela)
ALTER TABLE public.financeiro_contas_bancarias
  ADD COLUMN IF NOT EXISTS provedor_api   text CHECK (provedor_api IN ('inter','santander','itau','bradesco','bb','sicoob','cora')),
  ADD COLUMN IF NOT EXISTS api_ambiente   text NOT NULL DEFAULT 'producao' CHECK (api_ambiente IN ('producao','homologacao')),
  ADD COLUMN IF NOT EXISTS api_config     jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS api_ativo      boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS api_credenciais_ok boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS webhook_token  text;

-- 2) Credenciais sensíveis em tabela separada, SEM acesso pelo navegador.
--    Só o motor bancário (service_role) lê. A tela grava via RPC.
CREATE TABLE IF NOT EXISTS public.financeiro_bancos_credenciais (
  conta_bancaria_id uuid PRIMARY KEY REFERENCES public.financeiro_contas_bancarias(id) ON DELETE CASCADE,
  empresa_id        uuid,
  api_client_id     text,
  api_client_secret text,
  api_certificado_crt text,
  api_chave_privada_key text,
  atualizado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_por    uuid DEFAULT auth.uid()
);
REVOKE ALL ON public.financeiro_bancos_credenciais FROM anon, authenticated;
GRANT ALL ON public.financeiro_bancos_credenciais TO service_role;
ALTER TABLE public.financeiro_bancos_credenciais ENABLE ROW LEVEL SECURITY;
-- nenhuma policy para authenticated => bloqueado

-- 3) Títulos: campos universais de cobrança (padrão FEBRABAN)
ALTER TABLE public.financeiro_titulos
  ADD COLUMN IF NOT EXISTS nosso_numero        text,
  ADD COLUMN IF NOT EXISTS codigo_barras       text,
  ADD COLUMN IF NOT EXISTS cobranca_id_externo text,
  ADD COLUMN IF NOT EXISTS cobranca_pdf_url    text,
  ADD COLUMN IF NOT EXISTS cobranca_provedor   text,
  ADD COLUMN IF NOT EXISTS cobranca_status     text,
  ADD COLUMN IF NOT EXISTS cobranca_emitida_em timestamptz,
  ADD COLUMN IF NOT EXISTS cobranca_erro       text;
CREATE INDEX IF NOT EXISTS idx_titulos_cobranca_externo ON public.financeiro_titulos(cobranca_provedor, cobranca_id_externo);

-- 4) RPC: salvar credenciais (só quem enxerga a conta pela RLS e pode alterar)
CREATE OR REPLACE FUNCTION public.salvar_credenciais_banco(
  p_conta uuid, p_client_id text, p_client_secret text, p_crt text, p_key text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_emp uuid;
BEGIN
  -- a conta precisa estar visível ao usuário (RLS da empresa)
  SELECT empresa_id INTO v_emp FROM public.financeiro_contas_bancarias
   WHERE id = p_conta AND empresa_id IN (SELECT empresa_id FROM public.usuarios WHERE id = auth.uid() OR email = auth.email());
  IF NOT FOUND THEN RAISE EXCEPTION 'Conta bancária não encontrada para sua empresa'; END IF;

  INSERT INTO public.financeiro_bancos_credenciais AS c
    (conta_bancaria_id, empresa_id, api_client_id, api_client_secret, api_certificado_crt, api_chave_privada_key)
  VALUES (p_conta, v_emp, NULLIF(p_client_id,''), NULLIF(p_client_secret,''), NULLIF(p_crt,''), NULLIF(p_key,''))
  ON CONFLICT (conta_bancaria_id) DO UPDATE SET
    api_client_id         = COALESCE(NULLIF(p_client_id,''), c.api_client_id),
    api_client_secret     = COALESCE(NULLIF(p_client_secret,''), c.api_client_secret),
    api_certificado_crt   = COALESCE(NULLIF(p_crt,''), c.api_certificado_crt),
    api_chave_privada_key = COALESCE(NULLIF(p_key,''), c.api_chave_privada_key),
    atualizado_em = now(), atualizado_por = auth.uid();

  UPDATE public.financeiro_contas_bancarias SET
    api_credenciais_ok = EXISTS (SELECT 1 FROM public.financeiro_bancos_credenciais x WHERE x.conta_bancaria_id = p_conta
                                  AND x.api_client_id IS NOT NULL AND x.api_client_secret IS NOT NULL
                                  AND x.api_certificado_crt IS NOT NULL AND x.api_chave_privada_key IS NOT NULL),
    webhook_token = COALESCE(webhook_token, encode(gen_random_bytes(24),'hex'))
  WHERE id = p_conta;
END $$;
REVOKE ALL ON FUNCTION public.salvar_credenciais_banco(uuid,text,text,text,text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.salvar_credenciais_banco(uuid,text,text,text,text) TO authenticated;
