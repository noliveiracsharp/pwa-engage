-- Atende.ai — Linha do tempo (comentários e marcos) das tarefas do Planner
BEGIN;
ALTER TABLE public.tarefas_usuarios ADD COLUMN IF NOT EXISTS comentarios jsonb NOT NULL DEFAULT '[]'::jsonb;
COMMIT;
