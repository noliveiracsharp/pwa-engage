-- Atende.ai — Plano de Contas gerencial + rateio dos títulos por item / centro de custo
-- Rode inteiro no SQL Editor (pode rodar mais de uma vez).
-- Depende de: atendeai-regua-cobranca.sql (função cobranca_minha_empresa) e atendeai-seguranca-v3.sql.
BEGIN;

-- 1. Plano de Contas (árvore por empresa)
CREATE TABLE IF NOT EXISTS public.plano_contas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  codigo text NOT NULL,
  descricao text NOT NULL,
  natureza text NOT NULL DEFAULT 'despesa' CHECK (natureza IN ('receita', 'deducao', 'custo', 'despesa', 'financeiro')),
  plano_contas_pai_id uuid REFERENCES public.plano_contas(id) ON DELETE SET NULL,
  status boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, codigo)
);
CREATE INDEX IF NOT EXISTS plano_contas_empresa_idx ON public.plano_contas(empresa_id);
CREATE INDEX IF NOT EXISTS plano_contas_pai_idx ON public.plano_contas(plano_contas_pai_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.plano_contas TO authenticated;
GRANT ALL ON public.plano_contas TO service_role;
ALTER TABLE public.plano_contas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS plano_contas_empresa ON public.plano_contas;
CREATE POLICY plano_contas_empresa ON public.plano_contas FOR ALL TO authenticated
  USING (empresa_id = public.cobranca_minha_empresa())
  WITH CHECK (empresa_id = public.cobranca_minha_empresa());

-- 2. Conta gerencial padrão no cadastro de produtos/serviços e no título
ALTER TABLE public.itens ADD COLUMN IF NOT EXISTS plano_contas_id uuid REFERENCES public.plano_contas(id) ON DELETE SET NULL;
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS plano_contas_id uuid REFERENCES public.plano_contas(id) ON DELETE SET NULL;

-- 3. Linhas (itens / rateio) de cada título financeiro
CREATE TABLE IF NOT EXISTS public.financeiro_titulos_itens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  titulo_id uuid NOT NULL REFERENCES public.financeiro_titulos(id) ON DELETE CASCADE,
  item_id uuid REFERENCES public.itens(id) ON DELETE SET NULL,
  descricao text NOT NULL DEFAULT '',
  quantidade numeric(14,3) NOT NULL DEFAULT 1,
  valor numeric(14,2) NOT NULL DEFAULT 0,
  centro_custo_id uuid REFERENCES public.centro_custo(id) ON DELETE SET NULL,
  plano_contas_id uuid REFERENCES public.plano_contas(id) ON DELETE SET NULL,
  origem_tipo text NOT NULL DEFAULT 'manual' CHECK (origem_tipo IN ('manual', 'oferta_item', 'pedido_item')),
  origem_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fin_tit_itens_titulo_idx ON public.financeiro_titulos_itens(titulo_id);
CREATE INDEX IF NOT EXISTS fin_tit_itens_centro_idx ON public.financeiro_titulos_itens(centro_custo_id);
CREATE INDEX IF NOT EXISTS fin_tit_itens_conta_idx ON public.financeiro_titulos_itens(plano_contas_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.financeiro_titulos_itens TO authenticated;
GRANT ALL ON public.financeiro_titulos_itens TO service_role;
ALTER TABLE public.financeiro_titulos_itens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fin_tit_itens_empresa ON public.financeiro_titulos_itens;
CREATE POLICY fin_tit_itens_empresa ON public.financeiro_titulos_itens FOR ALL TO authenticated
  USING (empresa_id = public.cobranca_minha_empresa())
  WITH CHECK (empresa_id = public.cobranca_minha_empresa());

-- 4. Plano de Contas padrão: carrega para uma empresa (só cria o que faltar)
CREATE OR REPLACE FUNCTION public.plano_contas_carregar_padrao(p_empresa uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; v_pai uuid; n integer := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND p_empresa <> public.cobranca_minha_empresa() THEN
    RAISE EXCEPTION 'Empresa inválida' USING errcode = '42501';
  END IF;
  FOR r IN SELECT * FROM (VALUES
    ('1',      'RECEITAS',                                         'receita',    NULL),
    ('1.1',    'Receita Operacional Bruta',                        'receita',    '1'),
    ('1.1.01', 'Mensalidades e Recorrência',                       'receita',    '1.1'),
    ('1.1.02', 'Serviços de Instalação e Avulsos',                 'receita',    '1.1'),
    ('1.1.03', 'Venda de Mercadorias e Equipamentos',              'receita',    '1.1'),
    ('1.1.04', 'Locação e Comodato',                               'receita',    '1.1'),
    ('1.2',    'Deduções da Receita Bruta',                        'deducao',    '1'),
    ('1.2.01', 'Impostos sobre Serviços (ISS, Simples, PIS/COFINS)','deducao',   '1.2'),
    ('1.2.02', 'Impostos sobre Vendas (ICMS)',                     'deducao',    '1.2'),
    ('1.2.03', 'Descontos Comerciais e Devoluções',                'deducao',    '1.2'),
    ('2',      'CUSTOS DIRETOS',                                   'custo',      NULL),
    ('2.1',    'Custo dos Serviços Prestados',                     'custo',      '2'),
    ('2.1.01', 'Mão de obra técnica terceirizada',                 'custo',      '2.1'),
    ('2.1.02', 'Materiais e insumos de aplicação',                 'custo',      '2.1'),
    ('2.1.03', 'Sublocação de equipamentos',                       'custo',      '2.1'),
    ('2.2',    'Custo das Mercadorias Vendidas',                   'custo',      '2'),
    ('2.2.01', 'Aquisição de mercadorias para revenda',            'custo',      '2.2'),
    ('3',      'DESPESAS OPERACIONAIS',                            'despesa',    NULL),
    ('3.1',    'Pessoal e Encargos',                               'despesa',    '3'),
    ('3.1.01', 'Salários',                                         'despesa',    '3.1'),
    ('3.1.02', 'Pró-labore',                                       'despesa',    '3.1'),
    ('3.1.03', 'Encargos (FGTS / INSS)',                           'despesa',    '3.1'),
    ('3.1.04', 'Benefícios',                                       'despesa',    '3.1'),
    ('3.2',    'Ocupação',                                         'despesa',    '3'),
    ('3.2.01', 'Aluguel e condomínio',                             'despesa',    '3.2'),
    ('3.2.02', 'Água, luz e internet',                             'despesa',    '3.2'),
    ('3.2.03', 'Manutenção predial',                               'despesa',    '3.2'),
    ('3.3',    'Administrativas e TI',                             'despesa',    '3'),
    ('3.3.01', 'Softwares e SaaS',                                 'despesa',    '3.3'),
    ('3.3.02', 'Honorários (contábil, jurídico)',                  'despesa',    '3.3'),
    ('3.3.03', 'Material de escritório',                           'despesa',    '3.3'),
    ('3.3.04', 'Seguros',                                          'despesa',    '3.3'),
    ('3.4',    'Comerciais e Marketing',                           'despesa',    '3'),
    ('3.4.01', 'Comissões de vendas',                              'despesa',    '3.4'),
    ('3.4.02', 'Anúncios e mídia',                                 'despesa',    '3.4'),
    ('3.4.03', 'Eventos e brindes',                                'despesa',    '3.4'),
    ('4',      'RESULTADO FINANCEIRO',                             'financeiro', NULL),
    ('4.1',    'Receitas Financeiras',                             'financeiro', '4'),
    ('4.1.01', 'Rendimentos de aplicações',                        'financeiro', '4.1'),
    ('4.1.02', 'Juros e multas recebidos',                         'financeiro', '4.1'),
    ('4.2',    'Despesas Financeiras',                             'financeiro', '4'),
    ('4.2.01', 'Tarifas bancárias',                                'financeiro', '4.2'),
    ('4.2.02', 'Taxas de cartão e intermediação',                  'financeiro', '4.2'),
    ('4.2.03', 'Juros e multas pagos',                             'financeiro', '4.2')
  ) AS t(codigo, descricao, natureza, pai) LOOP
    SELECT id INTO v_pai FROM public.plano_contas WHERE empresa_id = p_empresa AND codigo = r.pai;
    INSERT INTO public.plano_contas (empresa_id, codigo, descricao, natureza, plano_contas_pai_id)
    VALUES (p_empresa, r.codigo, r.descricao, r.natureza, v_pai)
    ON CONFLICT (empresa_id, codigo) DO NOTHING;
    IF FOUND THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;
GRANT EXECUTE ON FUNCTION public.plano_contas_carregar_padrao(uuid) TO authenticated;

-- 5. Centros de Custo padrão (mesma árvore usada hoje) — só cria o que faltar
CREATE OR REPLACE FUNCTION public.centro_custo_carregar_padrao(p_empresa uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; v_pai uuid; n integer := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND p_empresa <> public.cobranca_minha_empresa() THEN
    RAISE EXCEPTION 'Empresa inválida' USING errcode = '42501';
  END IF;
  FOR r IN SELECT * FROM (VALUES
    ('1.0.0', 'Departamentos Administrativos (Despesas)', NULL),
    ('1.1.0', 'Desenvolvimento', '1.0.0'),
    ('1.2.0', 'Financeiro', '1.0.0'),
    ('1.3.0', 'Compras', '1.0.0'),
    ('1.4.0', 'Comercial', '1.0.0'),
    ('2.0.0', 'Prestação de Serviços (Receitas e Custos Diretos)', NULL),
    ('2.1.0', 'Assinaturas de Software (SaaS)', '2.0.0'),
    ('2.2.0', 'Contratos de Suporte e Manutenção', '2.0.0'),
    ('2.3.0', 'Projetos e Engenharia (Instalações)', '2.0.0'),
    ('3.0.0', 'Venda de Produtos e Equipamentos (Receitas e Custos Diretos)', NULL),
    ('3.1.0', 'Equipamentos de Segurança e CFTV', '3.0.0'),
    ('3.2.0', 'Equipamentos de Controle de Acesso', '3.0.0'),
    ('3.3.0', 'Materiais de Infraestrutura', '3.0.0'),
    ('3.4.0', 'Equipamentos de Informática', '3.0.0')
  ) AS t(codigo, descricao, pai) LOOP
    IF EXISTS (SELECT 1 FROM public.centro_custo WHERE empresa_id = p_empresa AND codigo = r.codigo) THEN CONTINUE; END IF;
    SELECT id INTO v_pai FROM public.centro_custo WHERE empresa_id = p_empresa AND codigo = r.pai LIMIT 1;
    INSERT INTO public.centro_custo (empresa_id, codigo, descricao, status, centro_custo_pai_id)
    VALUES (p_empresa, r.codigo, r.descricao, true, v_pai);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
GRANT EXECUTE ON FUNCTION public.centro_custo_carregar_padrao(uuid) TO authenticated;

-- 6. Carga inicial: todas as empresas recebem o Plano de Contas padrão
SELECT public.plano_contas_carregar_padrao(id) FROM public.empresas;

-- 7. Tela "Plano de Contas" no menu (abaixo de Financeiro) e permissões iguais às de /centro_custos
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Plano de Contas', '/plano_contas', 'list-tree', true, 50, true,
       (SELECT funcoes_pai_id FROM public.funcoes WHERE path = '/centro_custos' LIMIT 1)
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/plano_contas');

INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
SELECT m.perfil_id, f.id, m.can_read, m.can_create, m.can_update, m.can_delete
FROM public.menu m
JOIN public.funcoes c ON c.id = m.funcoes_id AND c.path = '/centro_custos'
CROSS JOIN (SELECT id FROM public.funcoes WHERE path = '/plano_contas') f
WHERE NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = f.id);

INSERT INTO public.seguranca_tabela_tela (tabela, path) VALUES
  ('plano_contas', '/plano_contas'), ('plano_contas', '/financeiro'), ('plano_contas', '/itens'),
  ('financeiro_titulos_itens', '/financeiro'), ('financeiro_titulos_itens', '/orcamentos'),
  ('financeiro_titulos_itens', '/cotacoes'), ('financeiro_titulos_itens', '/kanban')
ON CONFLICT DO NOTHING;

DROP TRIGGER IF EXISTS zz_validar_permissao ON public.plano_contas;
CREATE TRIGGER zz_validar_permissao BEFORE INSERT OR UPDATE OR DELETE ON public.plano_contas
  FOR EACH ROW EXECUTE FUNCTION public.app_validar_permissao();
DROP TRIGGER IF EXISTS zz_validar_permissao ON public.financeiro_titulos_itens;
CREATE TRIGGER zz_validar_permissao BEFORE INSERT OR UPDATE OR DELETE ON public.financeiro_titulos_itens
  FOR EACH ROW EXECUTE FUNCTION public.app_validar_permissao();

COMMIT;
