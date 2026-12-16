-- Atende.ai — Categorias do Financeiro gerenciáveis por empresa
BEGIN;

CREATE TABLE IF NOT EXISTS public.financeiro_categorias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  tipo text NOT NULL CHECK (tipo IN ('receber', 'pagar')),
  nome text NOT NULL,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS fin_categorias_unica
  ON public.financeiro_categorias (empresa_id, tipo, lower(nome));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.financeiro_categorias TO authenticated;
GRANT ALL ON public.financeiro_categorias TO service_role;
ALTER TABLE public.financeiro_categorias ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fin_cat_sel ON public.financeiro_categorias;
DROP POLICY IF EXISTS fin_cat_ins ON public.financeiro_categorias;
DROP POLICY IF EXISTS fin_cat_upd ON public.financeiro_categorias;
DROP POLICY IF EXISTS fin_cat_del ON public.financeiro_categorias;
CREATE POLICY fin_cat_sel ON public.financeiro_categorias FOR SELECT TO authenticated
  USING (empresa_id = ANY (public.app_empresas_leitura()) OR empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY fin_cat_ins ON public.financeiro_categorias FOR INSERT TO authenticated
  WITH CHECK (empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY fin_cat_upd ON public.financeiro_categorias FOR UPDATE TO authenticated
  USING (empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY fin_cat_del ON public.financeiro_categorias FOR DELETE TO authenticated
  USING (empresa_id::text = public.app_usuario_empresa_id()::text);

-- Carga inicial: categorias padrão para todas as empresas (não duplica)
INSERT INTO public.financeiro_categorias (empresa_id, tipo, nome)
SELECT e.id, c.tipo, c.nome
FROM public.empresas e
CROSS JOIN (VALUES
  ('receber', 'Venda / Oferta'), ('receber', 'Mensalidade'), ('receber', 'Serviço avulso'), ('receber', 'Outras receitas'),
  ('pagar', 'Fornecedores'), ('pagar', 'Despesas operacionais'), ('pagar', 'Comissões'), ('pagar', 'Reembolsos'),
  ('pagar', 'Impostos'), ('pagar', 'Folha'), ('pagar', 'Aluguel'), ('pagar', 'Energia / Água / Internet'), ('pagar', 'Outras despesas')
) AS c(tipo, nome)
ON CONFLICT DO NOTHING;

-- Categorias já usadas em lançamentos também viram cadastro
INSERT INTO public.financeiro_categorias (empresa_id, tipo, nome)
SELECT DISTINCT t.empresa_id::uuid, t.tipo, trim(t.categoria)
FROM public.financeiro_titulos t
WHERE t.empresa_id IS NOT NULL AND t.tipo IN ('receber', 'pagar') AND coalesce(trim(t.categoria), '') <> ''
ON CONFLICT DO NOTHING;

COMMIT;
