-- Limite compartilhado entre cartões (físico/virtual/adicional do mesmo contrato)
ALTER TABLE public.despesas_cartoes ADD COLUMN IF NOT EXISTS cartao_titular_id uuid REFERENCES public.despesas_cartoes(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS despesas_cartoes_titular_idx ON public.despesas_cartoes(cartao_titular_id);
