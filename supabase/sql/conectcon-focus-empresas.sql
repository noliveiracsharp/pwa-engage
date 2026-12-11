-- Sincronização de empresas com o Focus NFe (função focus-empresas).
-- Reaplicável. Guarda o id da empresa no Focus e a data da última sincronização.
BEGIN;
ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS focus_empresa_id text;
ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS focus_sincronizado_em timestamptz;
COMMIT;
