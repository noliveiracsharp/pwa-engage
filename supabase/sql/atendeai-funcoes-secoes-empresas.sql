-- Atende.ai: seções internas de Empresas viram funções filhas com permissão própria por perfil.
-- Cada perfil recebe as mesmas permissões que já tem em /empresas (nada muda até você ajustar em Funções).
BEGIN;

WITH pai AS (SELECT id FROM public.funcoes WHERE path = '/empresas' AND funcoes_pai_id IS NULL LIMIT 1),
novas(descricao, path, icone, ordem) AS (VALUES
  ('Dados cadastrais',        '/empresas/dados',      'file-text', 1),
  ('Campos personalizados',   '/empresas/campos',     'list',      3),
  ('Etiquetas',               '/empresas/etiquetas',  'tag',       4),
  ('Notas rápidas',           '/empresas/notas',      'sticky-note', 5),
  ('Inteligência Artificial', '/empresas/ia',         'bot',       6),
  ('Documentos',              '/empresas/documentos', 'paperclip', 7)
)
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT n.descricao, n.path, n.icone, false, n.ordem, true, pai.id
FROM novas n CROSS JOIN pai
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = n.path);

-- Canais & Instâncias continua como está (ordem 2)
UPDATE public.funcoes SET ordem = 2 WHERE path = '/instancias';

INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
SELECT m.perfil_id, f.id, m.can_read, m.can_create, m.can_update, m.can_delete
FROM public.menu m
JOIN public.funcoes p ON p.id = m.funcoes_id AND p.path = '/empresas' AND p.funcoes_pai_id IS NULL
JOIN public.funcoes f ON f.funcoes_pai_id = p.id AND f.path LIKE '/empresas/%'
WHERE NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = f.id);

COMMIT;
