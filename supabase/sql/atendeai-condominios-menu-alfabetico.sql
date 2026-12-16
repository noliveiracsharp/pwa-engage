-- Coloca as seções do menu do condomínio em ordem alfabética (ordem 1, 2, 3...).
-- Depois, mude a "ordem" em Funções para reposicionar qualquer item.
WITH r AS (
  SELECT id, ROW_NUMBER() OVER (ORDER BY descricao) AS n
    FROM public.funcoes WHERE path LIKE '/condominios/%'
)
UPDATE public.funcoes f SET ordem = r.n FROM r WHERE f.id = r.id;
