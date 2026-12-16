-- Gestão & Terceiros: os condomínios são cadastros de Clientes e Fornecedores (parceiros).
-- Os campos ficavam em empresas, por isso o Salvar não gravava nada. Rode no SQL Editor.
ALTER TABLE public.parceiros
  ADD COLUMN IF NOT EXISTS tipo_gestao text,
  ADD COLUMN IF NOT EXISTS administradora_id uuid REFERENCES public.parceiros(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS facilities_id uuid REFERENCES public.parceiros(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cond_contato_administradora text,
  ADD COLUMN IF NOT EXISTS cond_contato_portaria text,
  ADD COLUMN IF NOT EXISTS cond_portaria_modalidade text;

DO $$ BEGIN
  ALTER TABLE public.parceiros ADD CONSTRAINT parceiros_tipo_gestao_chk
    CHECK (tipo_gestao IS NULL OR tipo_gestao IN ('autogestao','terceirizada'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

NOTIFY pgrst, 'reload schema';
