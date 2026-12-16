-- Cadastro rápido de itens pelo técnico em campo + pendência para Compras
ALTER TABLE public.itens
  ADD COLUMN IF NOT EXISTS pendente_compras boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS referencia_campo text,
  ADD COLUMN IF NOT EXISTS cadastrado_por_id uuid;

CREATE INDEX IF NOT EXISTS idx_itens_pendente_compras
  ON public.itens (empresa_id) WHERE pendente_compras;

NOTIFY pgrst, 'reload schema';
