-- Cria a função "Atendimentos — Visão gerencial" (aba Todos + Dashboard).
-- Liberada automaticamente só para perfis cujo nome lembra gestão; ajuste depois em Perfis.
DO $$
DECLARE pai uuid; nova uuid;
BEGIN
  SELECT id INTO pai FROM public.funcoes WHERE path = '/atendimentos' AND funcoes_pai_id IS NULL LIMIT 1;
  IF pai IS NULL THEN RAISE NOTICE 'Função /atendimentos não encontrada'; RETURN; END IF;
  INSERT INTO public.funcoes (descricao, path, funcoes_pai_id, menu_ativo, status, ordem)
  SELECT 'Atendimentos — Visão gerencial (Todos e Dashboard)', '/atendimentos/gerencial', pai, false, true, 90
  WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/atendimentos/gerencial');
  SELECT id INTO nova FROM public.funcoes WHERE path = '/atendimentos/gerencial' LIMIT 1;
  INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
  SELECT m.perfil_id, nova, true, false, false, false
  FROM public.menu m JOIN public.perfil p ON p.id = m.perfil_id
  WHERE m.funcoes_id = pai AND p.descricao ~* '(gerent|gestor|diretor|supervis|coorden|admin|master)'
    AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = nova);
END $$;

SELECT p.descricao AS perfil FROM public.menu m JOIN public.perfil p ON p.id = m.perfil_id
JOIN public.funcoes f ON f.id = m.funcoes_id WHERE f.path = '/atendimentos/gerencial' ORDER BY 1;
