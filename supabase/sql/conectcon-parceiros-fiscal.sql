-- Campos fiscais no cadastro de Clientes e Fornecedores (parceiros)
ALTER TABLE public.parceiros ADD COLUMN IF NOT EXISTS codigo_ibge text;
ALTER TABLE public.parceiros ADD COLUMN IF NOT EXISTS inscricao_municipal text;
ALTER TABLE public.parceiros ADD COLUMN IF NOT EXISTS crt text;
NOTIFY pgrst, 'reload schema';
