-- Atende.ai — Comissões passam a ser aba do Financeiro (sai de Ofertas).
-- Idempotente. Cada perfil herda a permissão que já tinha em /comissoes (ou, se não tinha, a de /financeiro).
BEGIN;
DO $$
DECLARE pai_id uuid; antiga uuid; nova uuid;
BEGIN
  SELECT id INTO pai_id FROM public.funcoes WHERE path = '/financeiro' AND funcoes_pai_id IS NULL LIMIT 1;
  IF pai_id IS NULL THEN RAISE EXCEPTION 'Função /financeiro não encontrada'; END IF;
  SELECT id INTO antiga FROM public.funcoes WHERE path = '/comissoes' LIMIT 1;

  INSERT INTO public.funcoes (descricao, path, funcoes_pai_id, menu_ativo, status, ordem)
  SELECT 'Comissões', '/financeiro/comissoes', pai_id, false, true, 9
  WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/financeiro/comissoes');
  UPDATE public.funcoes SET funcoes_pai_id = pai_id, menu_ativo = false, status = true, descricao = 'Comissões'
  WHERE path = '/financeiro/comissoes';
  SELECT id INTO nova FROM public.funcoes WHERE path = '/financeiro/comissoes';

  -- Permissões: copia de /comissoes quando existir; senão de /financeiro.
  INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
  SELECT m.perfil_id, nova, m.can_read, m.can_create, m.can_update, m.can_delete
  FROM public.menu m
  WHERE m.funcoes_id = COALESCE(antiga, pai_id)
    AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = nova);

  -- Remove a aba antiga de Ofertas (permissões caem junto via ON DELETE CASCADE).
  IF antiga IS NOT NULL THEN
    DELETE FROM public.menu WHERE funcoes_id = antiga;
    DELETE FROM public.funcoes WHERE id = antiga;
  END IF;
END $$;
COMMIT;
