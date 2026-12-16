-- Atende.ai — Alçadas de compras (limite mensal + faixas) e campo Modelo nos itens.
-- Rodar no SQL Editor do Supabase. Idempotente.

ALTER TABLE public.compras_workflow_config
  ADD COLUMN IF NOT EXISTS limite_mensal numeric(14,2) NOT NULL DEFAULT 0 CHECK (limite_mensal >= 0),
  ADD COLUMN IF NOT EXISTS faixas jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.itens ADD COLUMN IF NOT EXISTS modelo text;

NOTIFY pgrst, 'reload schema';
