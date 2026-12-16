-- Remove a vertical Condomínios (tabelas, coluna e menu). Rode no SQL Editor.
BEGIN;
UPDATE public.financeiro_titulos SET cond_unidade_id = NULL WHERE cond_unidade_id IS NOT NULL;
ALTER TABLE public.financeiro_titulos DROP COLUMN IF EXISTS cond_unidade_id;
DROP TABLE IF EXISTS public.cond_unidades_veiculos CASCADE;
DROP TABLE IF EXISTS public.cond_unidades_vinculos CASCADE;
DROP TABLE IF EXISTS public.cond_unidades CASCADE;
DROP TABLE IF EXISTS public.cond_blocos CASCADE;
DROP FUNCTION IF EXISTS public.cond_unidades_set_parceiro() CASCADE;
ALTER TABLE public.parceiros DROP COLUMN IF EXISTS is_condominio;
DELETE FROM public.menu WHERE funcao_id IN (SELECT id FROM public.funcoes WHERE path = '/condominios');
DELETE FROM public.funcoes WHERE path = '/condominios';
COMMIT;
