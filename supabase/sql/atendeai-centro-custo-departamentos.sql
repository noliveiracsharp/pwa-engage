-- Centros de custo como departamentos/projetos (independente do Plano de Contas)
ALTER TABLE public.centro_custo ADD COLUMN IF NOT EXISTS tipo text;
ALTER TABLE public.centro_custo ADD COLUMN IF NOT EXISTS responsavel text;
