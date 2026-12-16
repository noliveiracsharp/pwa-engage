-- Atende.ai — Categorias de Produtos e Serviços por empresa (ERP comercial). Idempotente.
-- Cada empresa tem as próprias categorias, com Centro de Custo, Conta Gerencial e fiscal padrão.
-- Empresas atuais e novas recebem automaticamente as 15 categorias de fábrica.
BEGIN;

CREATE TABLE IF NOT EXISTS public.itens_categorias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  descricao text NOT NULL,
  centro_custo_id uuid REFERENCES public.centro_custo(id) ON DELETE SET NULL,
  plano_contas_id uuid REFERENCES public.plano_contas(id) ON DELETE SET NULL,
  cfop_padrao text,
  csosn_cst text,
  origem text,
  status boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS itens_categorias_empresa_nome ON public.itens_categorias (empresa_id, lower(descricao));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.itens_categorias TO authenticated;
GRANT ALL ON public.itens_categorias TO service_role;
ALTER TABLE public.itens_categorias ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS itens_categorias_empresa ON public.itens_categorias;
CREATE POLICY itens_categorias_empresa ON public.itens_categorias FOR ALL TO authenticated
  USING ((empresa_id = ANY (public.app_empresas_leitura()) OR empresa_id::text = public.app_usuario_empresa_id()::text))
  WITH CHECK ((empresa_id = ANY (public.app_empresas_leitura()) OR empresa_id::text = public.app_usuario_empresa_id()::text));

-- Kit de fábrica: cria as 15 categorias ligando centro/conta pelo CÓDIGO da própria empresa.
CREATE OR REPLACE FUNCTION public.itens_categorias_semear(p_empresa uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.itens_categorias (empresa_id, descricao, centro_custo_id, plano_contas_id, cfop_padrao, csosn_cst, origem)
  SELECT p_empresa, k.nome,
    (SELECT c.id FROM public.centro_custo c WHERE c.empresa_id = p_empresa AND c.codigo = k.centro LIMIT 1),
    (SELECT p.id FROM public.plano_contas p WHERE p.empresa_id = p_empresa AND p.codigo = k.conta LIMIT 1),
    CASE WHEN k.servico THEN NULL ELSE '5102' END,
    CASE WHEN k.servico THEN NULL ELSE '102' END,
    CASE WHEN k.servico THEN NULL ELSE '0' END
  FROM (VALUES
    ('Automação & Motores','2.1','1.1.03',false),
    ('Controle de Acesso & Portaria','2.1','1.1.03',false),
    ('Ferramentas, Insumos & EPIs','3.2','1.1.03',false),
    ('Informática & TI','3.1','1.1.03',false),
    ('Licenças & Software','1.1','1.1.01',true),
    ('Limpeza & Conservação','3.2','1.1.03',false),
    ('Material Elétrico & Iluminação','3.2','1.1.03',false),
    ('Material Hidráulico & Predial','3.2','1.1.03',false),
    ('Móveis & Utensílios','3.1','1.1.03',false),
    ('Papelaria & Escritório','3.2','1.1.03',false),
    ('Prevenção e Combate a Incêndio','2.1','1.1.03',false),
    ('Redes & Telecom','2.1','1.1.03',false),
    ('Segurança Eletrônica & CFTV','2.1','1.1.03',false),
    ('Serviços de Mão de Obra Avulsa','2.2','1.1.02',true),
    ('Serviços Recorrentes (Mensais)','1.2','1.1.01',true)
  ) AS k(nome, centro, conta, servico)
  WHERE NOT EXISTS (SELECT 1 FROM public.itens_categorias x WHERE x.empresa_id = p_empresa AND lower(x.descricao) = lower(k.nome));
$$;

-- Semeia as empresas já existentes
SELECT public.itens_categorias_semear(e.id) FROM public.empresas e;

-- Toda empresa nova já nasce com o kit
CREATE OR REPLACE FUNCTION public.trg_empresa_semear_categorias()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN PERFORM public.itens_categorias_semear(NEW.id); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS empresa_semear_categorias ON public.empresas;
CREATE TRIGGER empresa_semear_categorias AFTER INSERT ON public.empresas
  FOR EACH ROW EXECUTE FUNCTION public.trg_empresa_semear_categorias();

-- Função "Categorias" em Funções; cada perfil herda a permissão que tem em /itens.
DO $$
DECLARE pai uuid; nova uuid;
BEGIN
  SELECT id INTO pai FROM public.funcoes WHERE path = '/itens' LIMIT 1;
  INSERT INTO public.funcoes (descricao, path, funcoes_pai_id, menu_ativo, status, ordem)
  SELECT 'Categorias de Produtos e Serviços', '/itens_categorias', pai, false, true, 90
  WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/itens_categorias');
  SELECT id INTO nova FROM public.funcoes WHERE path = '/itens_categorias';
  IF pai IS NOT NULL THEN
    INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
    SELECT m.perfil_id, nova, m.can_read, m.can_create, m.can_update, m.can_delete
    FROM public.menu m WHERE m.funcoes_id = pai
      AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = nova);
  END IF;
END $$;

COMMIT;

SELECT empresa_id, count(*) AS categorias FROM public.itens_categorias GROUP BY empresa_id;
