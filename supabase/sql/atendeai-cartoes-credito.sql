-- Cartões de crédito vinculados à conta bancária, com limite total e melhor dia de compra
ALTER TABLE public.despesas_cartoes ADD COLUMN IF NOT EXISTS conta_bancaria_id uuid REFERENCES public.financeiro_contas_bancarias(id) ON DELETE SET NULL;
ALTER TABLE public.despesas_cartoes ADD COLUMN IF NOT EXISTS limite_total numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE public.despesas_cartoes ADD COLUMN IF NOT EXISTS melhor_dia_compra int CHECK (melhor_dia_compra BETWEEN 1 AND 31);
ALTER TABLE public.despesas_cartoes ADD COLUMN IF NOT EXISTS dia_vencimento int CHECK (dia_vencimento BETWEEN 1 AND 31);
UPDATE public.despesas_cartoes SET limite_total = limite_mensal WHERE limite_total = 0 AND limite_mensal > 0;
CREATE INDEX IF NOT EXISTS despesas_cartoes_conta_idx ON public.despesas_cartoes(conta_bancaria_id);
NOTIFY pgrst, 'reload schema';
