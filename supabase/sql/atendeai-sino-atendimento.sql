-- Sino de tranquilização nos atendimentos
ALTER TABLE public.atendimentos
  ADD COLUMN IF NOT EXISTS sino_ativo boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sino_intervalo_min integer NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS sino_mensagem text,
  ADD COLUMN IF NOT EXISTS sino_max_envios integer NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS sino_envios_feitos integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sino_proximo_envio timestamptz;

ALTER TABLE public.atendimentos DROP CONSTRAINT IF EXISTS atendimentos_sino_limites;
ALTER TABLE public.atendimentos ADD CONSTRAINT atendimentos_sino_limites
  CHECK (sino_intervalo_min BETWEEN 1 AND 60 AND sino_max_envios BETWEEN 1 AND 5);

CREATE INDEX IF NOT EXISTS idx_atendimentos_sino ON public.atendimentos (sino_proximo_envio) WHERE sino_ativo;

NOTIFY pgrst, 'reload schema';
