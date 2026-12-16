-- Atende.ai: submenu "DRE de Ofertas (Board)" dentro de Relatórios
-- Libera inicialmente aos mesmos perfis que já acessam /relatorios (somente leitura).
-- Depois ajuste quem vê em Funções / Perfis.
BEGIN;

INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'DRE de Ofertas (Board)', '/relatorios/dre-ofertas', 'presentation', true, 1, true,
       (SELECT id FROM public.funcoes WHERE path = '/relatorios' LIMIT 1)
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/relatorios/dre-ofertas');

INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
SELECT m.perfil_id, f.id, true, false, false, false
FROM public.menu m
JOIN public.funcoes p ON p.id = m.funcoes_id AND p.path = '/relatorios'
CROSS JOIN (SELECT id FROM public.funcoes WHERE path = '/relatorios/dre-ofertas') f
WHERE m.can_read = true
  AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = f.id);

COMMIT;
