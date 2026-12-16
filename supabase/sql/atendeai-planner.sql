-- Atende.ai — Planner pessoal (backlog, prioridade, estimativa, remarcações)
BEGIN;
ALTER TABLE public.tarefas_usuarios ADD COLUMN IF NOT EXISTS prioridade text NOT NULL DEFAULT 'media';
ALTER TABLE public.tarefas_usuarios ADD COLUMN IF NOT EXISTS estimativa_min integer;
ALTER TABLE public.tarefas_usuarios ADD COLUMN IF NOT EXISTS data_planejada date;
ALTER TABLE public.tarefas_usuarios ADD COLUMN IF NOT EXISTS remarcacoes integer NOT NULL DEFAULT 0;
DO $$ BEGIN
  ALTER TABLE public.tarefas_usuarios ADD CONSTRAINT tarefas_usuarios_prioridade_chk CHECK (prioridade IN ('alta','media','baixa'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS tarefas_usuarios_planejada_idx ON public.tarefas_usuarios(empresa_id, responsavel_id, data_planejada);
COMMIT;
