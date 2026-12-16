-- Atende.ai — Abas v2: Pessoas em Empresas, Manutenções com rota própria,
-- configurações de Ofertas/Compras como abas com acesso por perfil. Idempotente.
BEGIN;

-- 1) Pessoas passa a ser aba de Empresas
UPDATE public.funcoes f SET funcoes_pai_id = p.id
  FROM public.funcoes p WHERE p.path = '/empresas' AND p.funcoes_pai_id IS NULL AND f.path = '/pessoas';

-- 2) Manutenções: módulo raiz com a rota da tela de OS (corrige "página não encontrada")
DO $$ DECLARE g uuid; BEGIN
  SELECT id INTO g FROM public.funcoes WHERE funcoes_pai_id IS NULL
     AND (path = '/manutencoes' OR lower(descricao) IN ('manutenções','manutencoes')) LIMIT 1;
  IF g IS NOT NULL THEN
    UPDATE public.funcoes SET path = NULL WHERE path = '/manutencoes' AND id <> g;
    UPDATE public.funcoes SET path = '/manutencoes', status = true WHERE id = g;
    UPDATE public.funcoes SET status = true WHERE path = '/manutencoes/aprovar-levantamento';
  END IF;
END $$;

-- 3) Novas abas (filhas) com as mesmas permissões do módulo pai
DO $$ DECLARE r record; pai uuid; nova uuid; BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('/orcamentos','/orcamentos/captacao','Captação de leads',91),
    ('/orcamentos','/orcamentos/regua','Régua de acompanhamento',92),
    ('/orcamentos','/orcamentos/workflow','Workflow de aprovação',93),
    ('/cotacoes','/cotacoes/textos-whatsapp','Textos do WhatsApp',91),
    ('/cotacoes','/cotacoes/workflow','Workflow de aprovação',92)
  ) v(pai_path, path, descricao, ordem) LOOP
    SELECT id INTO pai FROM public.funcoes WHERE path = r.pai_path AND funcoes_pai_id IS NULL LIMIT 1;
    IF pai IS NULL THEN CONTINUE; END IF;
    INSERT INTO public.funcoes (descricao, path, funcoes_pai_id, menu_ativo, status, ordem)
      SELECT r.descricao, r.path, pai, false, true, r.ordem
       WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = r.path);
    UPDATE public.funcoes SET funcoes_pai_id = pai, status = true WHERE path = r.path;
    SELECT id INTO nova FROM public.funcoes WHERE path = r.path LIMIT 1;
    INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
      SELECT m.perfil_id, nova, m.can_read, m.can_create, m.can_update, m.can_delete
        FROM public.menu m WHERE m.funcoes_id = pai
         AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = nova);
  END LOOP;
END $$;

-- 4) "Menu ativo" deixou de existir na tela: raiz sempre no menu, filhas sempre abas
UPDATE public.funcoes SET menu_ativo = (funcoes_pai_id IS NULL);

COMMIT;
NOTIFY pgrst, 'reload schema';
