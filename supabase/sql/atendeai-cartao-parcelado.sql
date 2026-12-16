-- Compras parceladas no cartão de crédito corporativo (Contas a Pagar)
ALTER TABLE public.despesas_cartoes ADD COLUMN IF NOT EXISTS dia_vencimento int CHECK (dia_vencimento BETWEEN 1 AND 31);
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS cartao_id uuid REFERENCES public.despesas_cartoes(id) ON DELETE SET NULL;
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS forma_pagamento text;
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS data_compra date;
CREATE INDEX IF NOT EXISTS fin_titulos_cartao_idx ON public.financeiro_titulos(cartao_id, vencimento);
NOTIFY pgrst, 'reload schema';
