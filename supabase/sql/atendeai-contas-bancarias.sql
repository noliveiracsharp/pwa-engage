-- Atende.ai — Contas bancárias e cobrança Boleto + Pix no Financeiro
BEGIN;

CREATE TABLE IF NOT EXISTS public.financeiro_contas_bancarias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  descricao text NOT NULL,
  banco text NOT NULL DEFAULT '077',
  agencia text,
  conta text,
  digito text,
  convenio text,
  carteira text,
  titular_nome text,
  titular_documento text,
  cidade text,
  chave_pix text,
  multa_percentual numeric(6,2) NOT NULL DEFAULT 2,
  juros_mensal_percentual numeric(6,2) NOT NULL DEFAULT 1,
  instrucoes text,
  padrao boolean NOT NULL DEFAULT false,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fin_contas_empresa_idx ON public.financeiro_contas_bancarias(empresa_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.financeiro_contas_bancarias TO authenticated;
GRANT ALL ON public.financeiro_contas_bancarias TO service_role;
ALTER TABLE public.financeiro_contas_bancarias ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fin_contas_sel ON public.financeiro_contas_bancarias;
DROP POLICY IF EXISTS fin_contas_ins ON public.financeiro_contas_bancarias;
DROP POLICY IF EXISTS fin_contas_upd ON public.financeiro_contas_bancarias;
DROP POLICY IF EXISTS fin_contas_del ON public.financeiro_contas_bancarias;
CREATE POLICY fin_contas_sel ON public.financeiro_contas_bancarias FOR SELECT TO authenticated
  USING (empresa_id = ANY (public.app_empresas_leitura()) OR empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY fin_contas_ins ON public.financeiro_contas_bancarias FOR INSERT TO authenticated
  WITH CHECK (empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY fin_contas_upd ON public.financeiro_contas_bancarias FOR UPDATE TO authenticated
  USING (empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY fin_contas_del ON public.financeiro_contas_bancarias FOR DELETE TO authenticated
  USING (empresa_id::text = public.app_usuario_empresa_id()::text);

ALTER TABLE public.financeiro_titulos
  ADD COLUMN IF NOT EXISTS conta_bancaria_id uuid REFERENCES public.financeiro_contas_bancarias(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS nosso_numero text,
  ADD COLUMN IF NOT EXISTS linha_digitavel text,
  ADD COLUMN IF NOT EXISTS boleto_url text,
  ADD COLUMN IF NOT EXISTS pix_copia_cola text,
  ADD COLUMN IF NOT EXISTS cobranca_enviada_em timestamptz;

COMMIT;
