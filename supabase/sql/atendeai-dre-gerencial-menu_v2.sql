-- Atende.ai — Correção do agrupamento do DRE Gerencial
-- Baseado nos IDs confirmados no diagnóstico enviado em 23/10/2026.
-- Execute inteiro no SQL Editor. Não altera permissões nem políticas.
-- O agrupador possui path = '' (vazio), não NULL.
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.funcoes
    WHERE id = '18e54a8d-b1d4-4216-8bbf-c65dbb2f1013'
      AND descricao = 'Relatórios'
      AND NULLIF(btrim(path), '') IS NULL
      AND funcoes_pai_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Agrupador Relatórios não corresponde ao diagnóstico. Nenhuma alteração aplicada.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.funcoes
    WHERE id = '5a27fc96-3c90-4ace-a4b5-15689834955a'
      AND path = '/relatorios/dre-gerencial'
  ) THEN
    RAISE EXCEPTION 'DRE Gerencial não corresponde ao diagnóstico. Nenhuma alteração aplicada.';
  END IF;
END $$;

UPDATE public.funcoes
SET funcoes_pai_id = '18e54a8d-b1d4-4216-8bbf-c65dbb2f1013',
    ordem = 7
WHERE id = '5a27fc96-3c90-4ace-a4b5-15689834955a'
  AND path = '/relatorios/dre-gerencial';

COMMIT;

-- Deve retornar uma linha com agrupamento = 'OK', pai = 'Relatórios'.
SELECT f.descricao, f.path AS caminho,
       p.descricao AS pai, f.status AS ativo, f.menu_ativo AS exibe_no_menu,
       CASE WHEN f.funcoes_pai_id = '18e54a8d-b1d4-4216-8bbf-c65dbb2f1013'
            THEN 'OK' ELSE 'VERIFICAR' END AS agrupamento
FROM public.funcoes f
LEFT JOIN public.funcoes p ON p.id = f.funcoes_pai_id
WHERE f.id = '5a27fc96-3c90-4ace-a4b5-15689834955a';