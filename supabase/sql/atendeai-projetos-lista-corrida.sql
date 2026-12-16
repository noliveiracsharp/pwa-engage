-- Atende.ai — Lista corrida de Projetos + link direto dos avisos (idempotente)
ALTER TABLE public.projetos_tarefas ADD COLUMN IF NOT EXISTS tipo text NOT NULL DEFAULT 'Melhoria';
ALTER TABLE public.projetos_eventos ADD COLUMN IF NOT EXISTS tarefa_id uuid;
NOTIFY pgrst, 'reload schema';
