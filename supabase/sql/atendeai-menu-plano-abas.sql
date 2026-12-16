-- Atende.ai — Menu lateral plano + itens filhos como abas da tela pai. Idempotente.
BEGIN;

-- 1) Relatório de Atendimentos: nome próprio (acaba o "Atendimentos" duplicado)
UPDATE public.funcoes SET descricao = 'Relatório de Atendimentos', icone = 'headphones'
 WHERE path = '/relatorios/atendimentos';

-- 2) Pais de cada tela filha (path filho -> path pai)
WITH mapa(filho, pai) AS (VALUES
  ('/sdr', '/orcamentos'),
  ('/reembolsos', '/financeiro'),
  ('/laudos', '/manutencoes'),
  ('/marcas', '/itens'), ('/unid_medida', '/itens'), ('/itens_categorias', '/itens'), ('/estoque', '/itens'),
  ('/projetos/templates', '/projetos'),
  ('/usuarios', '/empresas'), ('/fluxos', '/empresas'), ('/instancias', '/empresas'), ('/funcoes', '/empresas'),
  ('/pessoas', '/parceiros'),
  ('/relatorios/atendimentos', '/relatorios'), ('/relatorios/board', '/relatorios'),
  ('/relatorios/comercial', '/relatorios'), ('/relatorios/dre-gerencial', '/relatorios'),
  ('/relatorios/dre-ofertas', '/relatorios'), ('/relatorios/envios', '/relatorios'),
  ('/relatorios/kpis', '/relatorios'), ('/auditoria', '/relatorios')
)
UPDATE public.funcoes f SET funcoes_pai_id = p.id
  FROM mapa m JOIN public.funcoes p ON p.path = m.pai AND p.funcoes_pai_id IS NULL
 WHERE f.path = m.filho AND f.id <> p.id;

-- 3) Agrupador sem rota (ex.: Manutenções): assume a rota do 1º filho e esse filho é desativado
DO $$ DECLARE g record; c record; BEGIN
  FOR g IN SELECT id FROM public.funcoes WHERE funcoes_pai_id IS NULL AND coalesce(path,'') = '' LOOP
    SELECT id, path INTO c FROM public.funcoes
     WHERE funcoes_pai_id = g.id AND coalesce(path,'') <> '' ORDER BY ordem NULLS LAST LIMIT 1;
    IF c.id IS NULL THEN CONTINUE; END IF;
    INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
      SELECT m.perfil_id, g.id, m.can_read, m.can_create, m.can_update, m.can_delete
        FROM public.menu m WHERE m.funcoes_id = c.id
         AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = g.id);
    UPDATE public.funcoes SET path = NULL, status = false WHERE id = c.id;
    UPDATE public.funcoes SET path = c.path WHERE id = g.id;
  END LOOP;
END $$;

-- 4) Filhos nunca no menu lateral; módulos raiz sempre no menu
UPDATE public.funcoes SET menu_ativo = false WHERE funcoes_pai_id IS NOT NULL;
UPDATE public.funcoes SET menu_ativo = true  WHERE funcoes_pai_id IS NULL AND status = true AND coalesce(path,'') <> '';

COMMIT;
NOTIFY pgrst, 'reload schema';
