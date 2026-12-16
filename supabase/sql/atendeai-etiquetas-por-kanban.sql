-- Atende.ai: etiquetas por quadro (Kanban). Vazio = etiqueta global (todos os quadros).
-- Idempotente; etiquetas já cadastradas continuam globais.
ALTER TABLE public.etiquetas
  ADD COLUMN IF NOT EXISTS kanban_id uuid REFERENCES public.kanban_nome(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS etiquetas_kanban_id_idx ON public.etiquetas (kanban_id);
