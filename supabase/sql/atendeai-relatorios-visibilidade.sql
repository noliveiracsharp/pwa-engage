-- Relatórios: público (todos com acesso à tela) ou privado (só quem criou)
ALTER TABLE public.relatorios ADD COLUMN IF NOT EXISTS visibilidade text NOT NULL DEFAULT 'publico'
  CHECK (visibilidade IN ('publico','privado'));
ALTER TABLE public.relatorios ADD COLUMN IF NOT EXISTS usuario_id uuid;
CREATE INDEX IF NOT EXISTS relatorios_usuario_idx ON public.relatorios (usuario_id);
