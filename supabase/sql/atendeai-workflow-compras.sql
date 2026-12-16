-- Atende.ai — Workflow de aprovação de compras (cotação → pedido de compra)
-- Rodar no SQL Editor do Supabase. Idempotente.

CREATE TABLE IF NOT EXISTS public.compras_workflow_config (
  empresa_id uuid PRIMARY KEY REFERENCES public.empresas(id) ON DELETE CASCADE,
  ativo boolean NOT NULL DEFAULT false,
  aprovador_principal_id uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
  aprovadores_adicionais jsonb NOT NULL DEFAULT '[]'::jsonb,
  regra_quorum text NOT NULL DEFAULT 'principal'
    CHECK (regra_quorum IN ('principal','principal_mais_um','todos')),
  valor_minimo numeric(14,2) NOT NULL DEFAULT 0 CHECK (valor_minimo >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wf_principal_obrigatorio CHECK (NOT ativo OR aprovador_principal_id IS NOT NULL)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.compras_workflow_config TO authenticated;
GRANT ALL ON public.compras_workflow_config TO service_role;
ALTER TABLE public.compras_workflow_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wf_cfg_empresa ON public.compras_workflow_config;
CREATE POLICY wf_cfg_empresa ON public.compras_workflow_config
  FOR ALL TO authenticated
  USING (empresa_id = public.app_usuario_empresa_id())
  WITH CHECK (empresa_id = public.app_usuario_empresa_id());

CREATE TABLE IF NOT EXISTS public.cotacao_aprovacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  cotacao_id uuid NOT NULL REFERENCES public.cotacoes(id) ON DELETE CASCADE,
  usuario_id uuid NOT NULL REFERENCES public.usuarios(id),
  status text NOT NULL CHECK (status IN ('aprovado','rejeitado')),
  justificativa text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rejeicao_justificada CHECK (status <> 'rejeitado' OR length(trim(coalesce(justificativa,''))) > 0)
);
CREATE INDEX IF NOT EXISTS cotacao_aprovacoes_cot_idx ON public.cotacao_aprovacoes(cotacao_id, created_at);
GRANT SELECT, INSERT ON public.cotacao_aprovacoes TO authenticated;
GRANT ALL ON public.cotacao_aprovacoes TO service_role;
ALTER TABLE public.cotacao_aprovacoes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cot_aprov_ler ON public.cotacao_aprovacoes;
CREATE POLICY cot_aprov_ler ON public.cotacao_aprovacoes
  FOR SELECT TO authenticated
  USING (empresa_id = public.app_usuario_empresa_id());

-- Só o próprio aprovador designado pode votar (histórico imutável: sem UPDATE/DELETE).
DROP POLICY IF EXISTS cot_aprov_votar ON public.cotacao_aprovacoes;
CREATE POLICY cot_aprov_votar ON public.cotacao_aprovacoes
  FOR INSERT TO authenticated
  WITH CHECK (
    empresa_id = public.app_usuario_empresa_id()
    AND EXISTS (
      SELECT 1 FROM public.usuarios u
      WHERE u.id = cotacao_aprovacoes.usuario_id
        AND lower(u.email) = lower(auth.jwt() ->> 'email')
    )
    AND EXISTS (
      SELECT 1 FROM public.compras_workflow_config c
      WHERE c.empresa_id = cotacao_aprovacoes.empresa_id AND c.ativo
        AND (c.aprovador_principal_id = cotacao_aprovacoes.usuario_id
             OR c.aprovadores_adicionais ? cotacao_aprovacoes.usuario_id::text)
    )
  );
