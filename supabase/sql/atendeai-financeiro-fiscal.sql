-- Atende.ai — Documentos fiscais separados no lançamento (NF-e produtos / NFS-e serviços)
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS nfe_numero text;
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS nfe_serie text;
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS nfe_valor numeric(14,2);
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS nfse_numero text;
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS nfse_rps text;
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS nfse_valor numeric(14,2);
NOTIFY pgrst, 'reload schema';
