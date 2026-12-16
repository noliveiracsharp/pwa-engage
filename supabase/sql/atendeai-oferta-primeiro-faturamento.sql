-- Data do primeiro faturamento das mensalidades da Oferta
ALTER TABLE public.orcamentos ADD COLUMN IF NOT EXISTS dt_primeiro_faturamento date;
NOTIFY pgrst, 'reload schema';
