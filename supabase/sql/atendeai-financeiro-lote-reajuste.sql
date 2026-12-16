-- Atende.ai — Financeiro: agendamento de pagamento e controle de reajuste anual (IPCA)
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS agendado_para date;
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS reajustado_em date;
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS reajuste_percentual numeric(8,4);
CREATE INDEX IF NOT EXISTS fin_titulos_agendado_idx ON public.financeiro_titulos(empresa_id, agendado_para) WHERE agendado_para IS NOT NULL;
NOTIFY pgrst, 'reload schema';
