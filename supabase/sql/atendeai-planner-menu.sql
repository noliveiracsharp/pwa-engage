-- Atende.ai — Planner como módulo próprio no menu lateral
-- Rode no SQL Editor do Supabase. Seguro para rodar mais de uma vez.

INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status)
SELECT 'Planner', '/planner', 'calendar-check', true, 5, true
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/planner');

UPDATE public.funcoes SET menu_ativo = true, status = true, descricao = 'Planner', icone = 'calendar-check'
WHERE path = '/planner';

-- Libera para TODOS os perfis (cada pessoa usa o próprio Planner). Ajuste em Funções/Perfis se quiser.
INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
SELECT p.id, f.id, true, true, true, true
FROM public.perfil p
JOIN public.funcoes f ON f.path = '/planner'
WHERE NOT EXISTS (SELECT 1 FROM public.menu m WHERE m.perfil_id = p.id AND m.funcoes_id = f.id);
