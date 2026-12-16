-- Atende.ai — Financeiro: centro de custo, competência, referência, conta bancária e NSU nos lançamentos
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS centro_custo_id uuid; -- sem FK: compatível com o tipo atual de centro_custo.id
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS data_competencia date;
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS codigo_referencia text;
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS conta_bancaria_id uuid REFERENCES public.financeiro_contas_bancarias(id) ON DELETE SET NULL;
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS nsu text;
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS forma_pagamento text;

UPDATE public.financeiro_titulos SET data_competencia = vencimento WHERE data_competencia IS NULL;

CREATE INDEX IF NOT EXISTS fin_titulos_centro_idx ON public.financeiro_titulos(centro_custo_id);
CREATE INDEX IF NOT EXISTS fin_titulos_competencia_idx ON public.financeiro_titulos(empresa_id, data_competencia);
NOTIFY pgrst, 'reload schema';
