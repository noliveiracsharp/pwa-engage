-- Etapas padrão da IA e da Equipe no Kanban
ALTER TABLE public.kanban_etapas ADD COLUMN IF NOT EXISTS is_default_ia boolean NOT NULL DEFAULT false;
ALTER TABLE public.kanban_etapas ADD COLUMN IF NOT EXISTS is_default_humano boolean NOT NULL DEFAULT false;
NOTIFY pgrst, 'reload schema';
