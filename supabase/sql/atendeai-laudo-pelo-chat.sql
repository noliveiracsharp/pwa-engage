-- Liga laudos técnicos à conversa de atendimento de onde foram solicitados.
ALTER TABLE public.laudos_tecnicos ADD COLUMN IF NOT EXISTS atendimento_id uuid;
CREATE INDEX IF NOT EXISTS laudos_tecnicos_atendimento_idx ON public.laudos_tecnicos (atendimento_id);
