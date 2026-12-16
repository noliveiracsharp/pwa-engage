-- Serviços terceirizados nas Ofertas: quem executa e qual fornecedor recebe.
ALTER TABLE public.orcamento_itens ADD COLUMN IF NOT EXISTS execucao text NOT NULL DEFAULT 'interno';
ALTER TABLE public.orcamento_itens ADD COLUMN IF NOT EXISTS fornecedor_id uuid REFERENCES public.parceiros(id) ON DELETE SET NULL;
DO $$ BEGIN
  ALTER TABLE public.orcamento_itens ADD CONSTRAINT orcamento_itens_execucao_chk CHECK (execucao IN ('interno','terceiro'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS orcamento_itens_fornecedor_idx ON public.orcamento_itens(fornecedor_id);
NOTIFY pgrst, 'reload schema';
