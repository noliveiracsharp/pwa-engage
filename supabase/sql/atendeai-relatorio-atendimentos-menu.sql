-- Atende.ai — Relatório de Atendimentos como Função própria (submenu de Relatórios)
-- Rode no SQL Editor do Supabase. Seguro para rodar mais de uma vez.

INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status)
SELECT 'Atendimentos', '/relatorios/atendimentos', 'message-circle', true, 8, true
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/relatorios/atendimentos');

UPDATE public.funcoes
SET funcoes_pai_id = (SELECT id FROM public.funcoes WHERE descricao = 'Relatórios' AND path IS NULL LIMIT 1),
    menu_ativo = true, status = true, descricao = 'Atendimentos', icone = 'message-circle'
WHERE path = '/relatorios/atendimentos';

-- Libera para perfis Administrador; os demais perfis você marca em Funções/Perfis.
INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
SELECT p.id, f.id, true, false, false, false
FROM public.perfil p
JOIN public.funcoes f ON f.path = '/relatorios/atendimentos'
WHERE p.descricao ILIKE 'administrador%'
  AND NOT EXISTS (SELECT 1 FROM public.menu m WHERE m.perfil_id = p.id AND m.funcoes_id = f.id);
