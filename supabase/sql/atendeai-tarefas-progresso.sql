-- Atende.ai — Progresso (0/25/50/75/100) nas tarefas do Planner
ALTER TABLE public.tarefas_usuarios ADD COLUMN IF NOT EXISTS progresso integer NOT NULL DEFAULT 0;
DO $$ BEGIN
  ALTER TABLE public.tarefas_usuarios ADD CONSTRAINT tarefas_usuarios_progresso_chk CHECK (progresso BETWEEN 0 AND 100);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
UPDATE public.tarefas_usuarios SET progresso = 100 WHERE status = 'concluida' AND progresso <> 100;
NOTIFY pgrst, 'reload schema';
