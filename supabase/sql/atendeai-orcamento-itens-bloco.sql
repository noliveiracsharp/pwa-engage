-- Blocos/ambientes nos itens da Oferta (opcional)
ALTER TABLE public.orcamento_itens ADD COLUMN IF NOT EXISTS bloco text;
NOTIFY pgrst, 'reload schema';
