-- Antecedência (dias) do aviso de fim de mandato do síndico, por condomínio.
ALTER TABLE public.cond_sindicatura
  ADD COLUMN IF NOT EXISTS alerta_dias integer CHECK (alerta_dias IS NULL OR alerta_dias BETWEEN 0 AND 365);
COMMENT ON COLUMN public.cond_sindicatura.alerta_dias IS 'Dias de antecedência para avisar o fim do mandato (NULL = 60).';
NOTIFY pgrst, 'reload schema';
