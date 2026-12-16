-- Atende.ai — vincula Pedidos de Compra à Oferta (gerados a partir dos itens da Oferta)
ALTER TABLE public.pedidos_compra
  ADD COLUMN IF NOT EXISTS orcamento_id uuid REFERENCES public.orcamentos(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS pedidos_compra_orcamento_idx ON public.pedidos_compra(orcamento_id);
NOTIFY pgrst, 'reload schema';
