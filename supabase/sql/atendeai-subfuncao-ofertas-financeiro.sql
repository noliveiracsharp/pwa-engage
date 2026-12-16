-- Atende.ai — Subfunção "Ofertas — Financeiro & Comissões" (/orcamentos/financeiro)
-- Copia as permissões atuais de Ofertas para não mudar nada hoje; ajuste por perfil em Funções.
DO $$
DECLARE pai_id uuid; nova_id uuid;
BEGIN
  SELECT id INTO pai_id FROM public.funcoes WHERE path = '/orcamentos' AND funcoes_pai_id IS NULL LIMIT 1;
  IF pai_id IS NULL THEN RAISE NOTICE 'Função /orcamentos não encontrada.'; RETURN; END IF;

  INSERT INTO public.funcoes (descricao, path, funcoes_pai_id, menu_ativo, status, ordem)
  SELECT 'Ofertas — Financeiro & Comissões', '/orcamentos/financeiro', pai_id, false, true, 20
  WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/orcamentos/financeiro');

  SELECT id INTO nova_id FROM public.funcoes WHERE path = '/orcamentos/financeiro' LIMIT 1;

  INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
  SELECT m.perfil_id, nova_id, m.can_read, m.can_create, m.can_update, m.can_delete
  FROM public.menu m
  WHERE m.funcoes_id = pai_id
    AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = nova_id);
END $$;

SELECT f.path, f.descricao, count(m.*) AS perfis
FROM public.funcoes f LEFT JOIN public.menu m ON m.funcoes_id = f.id
WHERE f.path = '/orcamentos/financeiro' GROUP BY 1,2;
