-- Atende.ai — Hierarquia de Relatórios (cada relatório com permissão própria por perfil)
-- Rode no SQL Editor do Supabase. Seguro para rodar mais de uma vez.

-- 1) Agrupador "Relatórios" (sem tela própria)
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Relatórios', NULL, 'bar-chart-3', true,
       COALESCE((SELECT ordem FROM public.funcoes WHERE path = '/relatorios' LIMIT 1), 90), true, NULL
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE descricao = 'Relatórios' AND path IS NULL);

-- 2) Cria os relatórios que ainda não existem
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status)
SELECT v.descricao, v.path, v.icone, true, v.ordem, true
FROM (VALUES
  ('Auditoria LGPD',          '/auditoria',               'shield-check', 1),
  ('Relatórios Geral',        '/relatorios',              'file-text',    2),
  ('DRE de Ofertas (Board)',  '/relatorios/dre-ofertas',  'presentation', 3),
  ('Painel Comercial',        '/relatorios/comercial',    'target',       4),
  ('Painel Board',            '/relatorios/board',        'trending-up',  5),
  ('Cockpit de KPIs',         '/relatorios/kpis',         'zap',          6)
) AS v(descricao, path, icone, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = v.path);

-- 3) Pendura os 6 abaixo do agrupador, na ordem pedida
UPDATE public.funcoes f
SET funcoes_pai_id = (SELECT id FROM public.funcoes WHERE descricao = 'Relatórios' AND path IS NULL LIMIT 1),
    menu_ativo = true,
    ordem = v.ordem,
    descricao = v.descricao
FROM (VALUES
  ('/auditoria', 'Auditoria LGPD', 1),
  ('/relatorios', 'Relatórios Geral', 2),
  ('/relatorios/dre-ofertas', 'DRE de Ofertas (Board)', 3),
  ('/relatorios/comercial', 'Painel Comercial', 4),
  ('/relatorios/board', 'Painel Board', 5),
  ('/relatorios/kpis', 'Cockpit de KPIs', 6)
) AS v(path, descricao, ordem)
WHERE f.path = v.path;

-- 4) Agrupador e relatórios liberados (somente leitura) ao perfil Administrador de cada empresa
INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
SELECT p.id, f.id, true, true, true, true
FROM public.perfil p
CROSS JOIN public.funcoes f
WHERE p.descricao ILIKE 'administrador%'
  AND (f.path IN ('/auditoria','/relatorios','/relatorios/dre-ofertas','/relatorios/comercial','/relatorios/board','/relatorios/kpis')
       OR (f.descricao = 'Relatórios' AND f.path IS NULL))
  AND NOT EXISTS (SELECT 1 FROM public.menu m WHERE m.perfil_id = p.id AND m.funcoes_id = f.id);

-- Depois: em Funções/Perfis, marque para cada perfil quais relatórios ele pode ver.
