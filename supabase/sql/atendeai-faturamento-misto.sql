-- Atende.ai — Faturamento misto (vários pagadores na mesma Oferta)
-- Rode no SQL Editor do Supabase.

-- Quem paga cada item da Oferta (NULL = o próprio cliente da Oferta)
ALTER TABLE public.orcamento_itens
  ADD COLUMN IF NOT EXISTS faturar_para_id uuid REFERENCES public.parceiros(id) ON DELETE SET NULL;

-- Marca Ofertas com mais de um pagador
ALTER TABLE public.orcamentos
  ADD COLUMN IF NOT EXISTS faturamento_misto boolean NOT NULL DEFAULT false;

-- Cliente que recebe o serviço quando quem paga é outro (administradora, facilities, sindicatura…)
ALTER TABLE public.financeiro_titulos
  ADD COLUMN IF NOT EXISTS cliente_atendido_id uuid REFERENCES public.parceiros(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_orcamento_itens_faturar_para ON public.orcamento_itens(faturar_para_id);
CREATE INDEX IF NOT EXISTS idx_fin_titulos_cliente_atendido ON public.financeiro_titulos(cliente_atendido_id);

NOTIFY pgrst, 'reload schema';
