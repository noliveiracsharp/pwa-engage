-- Atende.ai — Gestão condominial: Administradora, Facilities e Tipo de gestão
-- Rode no SQL Editor. Não altera dados existentes.
BEGIN;

ALTER TABLE public.empresas
  ADD COLUMN IF NOT EXISTS tipo_gestao text,
  ADD COLUMN IF NOT EXISTS administradora_id uuid REFERENCES public.empresas(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS facilities_id uuid REFERENCES public.empresas(id) ON DELETE SET NULL;

DO $$ BEGIN
  ALTER TABLE public.empresas ADD CONSTRAINT empresas_tipo_gestao_chk
    CHECK (tipo_gestao IS NULL OR tipo_gestao IN ('administradora','autogestao'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.empresas ADD CONSTRAINT empresas_gestao_nao_propria_chk
    CHECK ((administradora_id IS NULL OR administradora_id <> id) AND (facilities_id IS NULL OR facilities_id <> id));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS empresas_administradora_idx ON public.empresas(administradora_id) WHERE administradora_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS empresas_facilities_idx ON public.empresas(facilities_id) WHERE facilities_id IS NOT NULL;

-- A view de compatibilidade "parceiros" precisa expor as novas colunas.
DO $$
DECLARE def text;
BEGIN
  SELECT pg_get_viewdef('public.parceiros'::regclass, true) INTO def;
  IF def NOT ILIKE '%administradora_id%' AND def ILIKE '%SELECT e.*%' THEN
    RAISE NOTICE 'View parceiros usa e.* — recrie-a para incluir as colunas novas.';
  END IF;
EXCEPTION WHEN undefined_table THEN NULL;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Conferência
SELECT column_name FROM information_schema.columns
WHERE table_schema='public' AND table_name='empresas'
  AND column_name IN ('tipo_gestao','administradora_id','facilities_id');
