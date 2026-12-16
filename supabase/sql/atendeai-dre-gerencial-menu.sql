BEGIN;
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'DRE Gerencial', '/relatorios/dre-gerencial', 'calculator', true, 7, true,
  (SELECT id FROM public.funcoes WHERE descricao = 'Relatórios' AND path IS NULL LIMIT 1)
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/relatorios/dre-gerencial');

UPDATE public.funcoes
SET funcoes_pai_id = (SELECT id FROM public.funcoes WHERE descricao = 'Relatórios' AND path IS NULL LIMIT 1),
    menu_ativo = true, ordem = 7, status = true
WHERE path = '/relatorios/dre-gerencial';

INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
SELECT DISTINCT ON (m.perfil_id) m.perfil_id, f.id, m.can_read, m.can_create, m.can_update, m.can_delete
FROM public.menu m
JOIN public.funcoes p ON p.id = m.funcoes_id
JOIN public.funcoes f ON f.path = '/relatorios/dre-gerencial'
WHERE ((p.descricao = 'Relatórios' AND p.path IS NULL) OR p.path = '/relatorios')
  AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = f.id);
COMMIT;
