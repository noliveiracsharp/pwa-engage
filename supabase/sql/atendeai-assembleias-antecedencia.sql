-- Antecedência mínima de convocação e convocação emergencial (rodar uma vez)
ALTER TABLE public.cond_config ADD COLUMN IF NOT EXISTS assembleia_antecedencia_ago integer NOT NULL DEFAULT 8 CHECK (assembleia_antecedencia_ago >= 0);
ALTER TABLE public.cond_config ADD COLUMN IF NOT EXISTS assembleia_antecedencia_age integer NOT NULL DEFAULT 8 CHECK (assembleia_antecedencia_age >= 0);
ALTER TABLE public.cond_assembleias ADD COLUMN IF NOT EXISTS emergencial boolean NOT NULL DEFAULT false;
ALTER TABLE public.cond_assembleias ADD COLUMN IF NOT EXISTS justificativa_emergencia text;
ALTER TABLE public.cond_assembleias ADD COLUMN IF NOT EXISTS convocada_em timestamptz;
NOTIFY pgrst, 'reload schema';
