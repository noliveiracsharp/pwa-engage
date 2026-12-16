-- Atende.ai — Dias de pagamento de reembolsos (por empresa)
-- Rode no SQL Editor. Pode rodar mais de uma vez.
BEGIN;
CREATE TABLE IF NOT EXISTS public.despesas_politica (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL UNIQUE REFERENCES public.empresas(id) ON DELETE CASCADE,
  dias_pagamento int[] NOT NULL DEFAULT '{}',
  dias_corte int NOT NULL DEFAULT 0 CHECK (dias_corte >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.despesas_politica TO authenticated;
GRANT ALL ON public.despesas_politica TO service_role;
ALTER TABLE public.despesas_politica ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS despesas_politica_sel ON public.despesas_politica;
DROP POLICY IF EXISTS despesas_politica_ins ON public.despesas_politica;
DROP POLICY IF EXISTS despesas_politica_upd ON public.despesas_politica;
CREATE POLICY despesas_politica_sel ON public.despesas_politica FOR SELECT TO authenticated
  USING (public.app_is_master() OR empresa_id = ANY (public.app_empresas_leitura()) OR empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY despesas_politica_ins ON public.despesas_politica FOR INSERT TO authenticated
  WITH CHECK (public.app_is_master() OR empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY despesas_politica_upd ON public.despesas_politica FOR UPDATE TO authenticated
  USING (public.app_is_master() OR empresa_id::text = public.app_usuario_empresa_id()::text);
COMMIT;
