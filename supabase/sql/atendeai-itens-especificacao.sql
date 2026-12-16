-- Atende.ai: descrição padrão do item que carrega no Detalhe da Oferta
ALTER TABLE public.itens ADD COLUMN IF NOT EXISTS especificacao text;
NOTIFY pgrst, 'reload schema';
