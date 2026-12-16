-- Atende.ai — Diagnóstico do DRE Gerencial ausente
-- Execute inteiro no MESMO SQL Editor em que executou o cadastro.
-- SOMENTE CONSULTA: não altera cadastros, permissões nem políticas.
-- Envie uma imagem da tabela de resultado (inclusive se o cadastro estiver AUSENTE).

WITH relevantes AS (
  SELECT f.*
  FROM public.funcoes f
  WHERE f.path = '/relatorios'
     OR f.path LIKE '/relatorios/%'
     OR f.descricao ILIKE '%relat%'
     OR f.descricao ILIKE '%DRE%Gerencial%'
), diagnostico AS (
  SELECT
    f.id::text AS funcao_id,
    f.descricao,
    f.path AS caminho,
    f.status AS ativo,
    f.menu_ativo AS exibe_no_menu,
    f.funcoes_pai_id::text AS pai_id,
    p.descricao AS nome_pai,
    p.path AS caminho_pai,
    (SELECT count(*) FROM public.menu m WHERE m.funcoes_id = f.id) AS permissoes_cadastradas,
    (SELECT count(*) FROM public.menu m WHERE m.funcoes_id = f.id AND m.can_read IS TRUE) AS perfis_com_leitura,
    (SELECT count(*) FROM public.vw_menu_usuario_perfil v
      WHERE coalesce(to_jsonb(v)->>'funcao_id', to_jsonb(v)->>'funcoes_id') = f.id::text
        AND to_jsonb(v)->>'can_read' IN ('true', '1')) AS linhas_com_leitura_na_view,
    CASE
      WHEN f.funcoes_pai_id = f.id THEN 'ERRO: função é pai de si mesma'
      WHEN f.funcoes_pai_id IS NOT NULL AND p.id IS NULL THEN 'ERRO: pai não encontrado'
      WHEN f.path = '/relatorios/dre-gerencial' AND f.funcoes_pai_id IS NULL THEN 'DRE cadastrado fora do agrupador'
      ELSE 'Cadastro encontrado'
    END AS resultado
  FROM relevantes f
  LEFT JOIN public.funcoes p ON p.id = f.funcoes_pai_id
)
SELECT * FROM diagnostico
UNION ALL
SELECT
  NULL::text, 'DRE Gerencial', '/relatorios/dre-gerencial',
  NULL::boolean, NULL::boolean, NULL::text, NULL::text, NULL::text,
  0::bigint, 0::bigint, 0::bigint,
  'AUSENTE: o cadastro exato não existe neste banco'
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/relatorios/dre-gerencial')
ORDER BY caminho NULLS FIRST, descricao;