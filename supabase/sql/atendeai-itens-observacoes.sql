-- Atende.ai: campo Observações no cadastro de itens
ALTER TABLE public.itens ADD COLUMN IF NOT EXISTS observacoes text;
NOTIFY pgrst, 'reload schema';
