-- Seções internas (abas) de Clientes e Fornecedores e de Ofertas em Funções.
-- Idempotente. Cada perfil herda a permissão que já tem na tela pai.
DO $$
DECLARE r record; pai_id bigint;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('/parceiros','/parceiros/dados','Dados gerais',1),
    ('/parceiros','/parceiros/fiscal','Fiscal e Atividades',2),
    ('/parceiros','/parceiros/qsa','Quadro Societário',3),
    ('/parceiros','/parceiros/contatos','Contatos',4),
    ('/parceiros','/parceiros/documentos','Documentos',5),
    ('/orcamentos','/orcamentos/crm','CRM & Atendimento',1),
    ('/orcamentos','/orcamentos/financeiro','Financeiro & Comissões',2)
  ) AS t(pai, path, descricao, ordem) LOOP
    SELECT id INTO pai_id FROM public.funcoes WHERE path = r.pai AND funcoes_pai_id IS NULL LIMIT 1;
    CONTINUE WHEN pai_id IS NULL;
    INSERT INTO public.funcoes (descricao, path, funcoes_pai_id, menu_ativo, status, ordem)
    SELECT r.descricao, r.path, pai_id, false, true, r.ordem
    WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = r.path);

    INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
    SELECT m.perfil_id, f.id, m.can_read, m.can_create, m.can_update, m.can_delete
    FROM public.menu m JOIN public.funcoes f ON f.path = r.path
    WHERE m.funcoes_id = pai_id
      AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = f.id);
  END LOOP;
END $$;
