-- Atende.ai — Comissão liberada conforme o cliente paga as parcelas
-- Rode no SQL Editor.

-- 1) Regra de liberação (guardada nos parâmetros da empresa)
ALTER TABLE public.comissao_parametros ADD COLUMN IF NOT EXISTS liberacao text NOT NULL DEFAULT 'recebimento';
ALTER TABLE public.comissao_parametros ADD COLUMN IF NOT EXISTS entrada_pct numeric NOT NULL DEFAULT 0;

-- 2) Quanto de cada comissão já foi pago (pagamentos parciais)
ALTER TABLE public.orcamento_comissoes ADD COLUMN IF NOT EXISTS valor_pago numeric NOT NULL DEFAULT 0;
UPDATE public.orcamento_comissoes SET valor_pago = valor WHERE status = 'paga' AND COALESCE(valor_pago, 0) = 0;

-- 3) Parcelas recebidas do cliente
CREATE TABLE IF NOT EXISTS public.orcamento_recebimentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  orcamento_id uuid NOT NULL REFERENCES public.orcamentos(id) ON DELETE CASCADE,
  parcela_numero integer NOT NULL,
  valor numeric NOT NULL DEFAULT 0,
  recebido_em date NOT NULL DEFAULT CURRENT_DATE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (orcamento_id, parcela_numero)
);
CREATE INDEX IF NOT EXISTS orcamento_recebimentos_empresa_idx ON public.orcamento_recebimentos (empresa_id);

ALTER TABLE public.orcamento_recebimentos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS orcamento_recebimentos_sel ON public.orcamento_recebimentos;
DROP POLICY IF EXISTS orcamento_recebimentos_ins ON public.orcamento_recebimentos;
DROP POLICY IF EXISTS orcamento_recebimentos_upd ON public.orcamento_recebimentos;
DROP POLICY IF EXISTS orcamento_recebimentos_del ON public.orcamento_recebimentos;
CREATE POLICY orcamento_recebimentos_sel ON public.orcamento_recebimentos FOR SELECT TO authenticated
  USING (empresa_id = ANY (public.app_empresas_leitura()) OR empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY orcamento_recebimentos_ins ON public.orcamento_recebimentos FOR INSERT TO authenticated
  WITH CHECK (empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY orcamento_recebimentos_upd ON public.orcamento_recebimentos FOR UPDATE TO authenticated
  USING (empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY orcamento_recebimentos_del ON public.orcamento_recebimentos FOR DELETE TO authenticated
  USING (empresa_id::text = public.app_usuario_empresa_id()::text);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.orcamento_recebimentos TO authenticated;
