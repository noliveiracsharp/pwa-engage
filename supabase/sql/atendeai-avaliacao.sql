-- Avaliação (CSAT) do atendimento: nota de 1 a 5
ALTER TABLE public.atendimentos ADD COLUMN IF NOT EXISTS nota integer;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'atendimentos_nota_check') THEN
    ALTER TABLE public.atendimentos ADD CONSTRAINT atendimentos_nota_check CHECK (nota IS NULL OR nota BETWEEN 0 AND 5);
  END IF;
END $$;
NOTIFY pgrst, 'reload schema';
