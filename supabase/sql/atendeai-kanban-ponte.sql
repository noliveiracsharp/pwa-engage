-- Atende.ai: ponte entre quadros (criar card em outro Kanban ao entrar na etapa)
ALTER TABLE public.kanban_etapas
  ADD COLUMN IF NOT EXISTS acao_kanban_destino_id uuid NULL,
  ADD COLUMN IF NOT EXISTS acao_etapa_destino_id uuid NULL;
NOTIFY pgrst, 'reload schema';
