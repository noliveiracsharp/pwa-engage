-- Atende.ai — Módulo de Comissionamento (memória de cálculo da Oferta + extrato)
-- Rode no SQL Editor. Depois cadastre a função /comissoes em Funções e libere aos perfis.

-- Parâmetros por natureza (imposto, outros custos, base de cálculo)
CREATE TABLE IF NOT EXISTS public.comissao_parametros (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  natureza text NOT NULL CHECK (natureza IN ('produto','servico','recorrente')),
  imposto_pct numeric(7,3) NOT NULL DEFAULT 0,
  outros_custos_pct numeric(7,3) NOT NULL DEFAULT 0,
  base text NOT NULL DEFAULT 'liquido' CHECK (base IN ('liquido','bruto')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, natureza)
);

-- Papéis comissionados (Vendas, Compras, Integrador...) com % por natureza
CREATE TABLE IF NOT EXISTS public.comissao_papeis (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nome text NOT NULL,
  ordem int NOT NULL DEFAULT 0,
  ativo boolean NOT NULL DEFAULT true,
  pct_produto numeric(7,3) NOT NULL DEFAULT 0,
  pct_servico numeric(7,3) NOT NULL DEFAULT 0,
  pct_recorrente numeric(7,3) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Comissões registradas por oferta (foto do cálculo no momento do registro)
CREATE TABLE IF NOT EXISTS public.orcamento_comissoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  orcamento_id uuid NOT NULL REFERENCES public.orcamentos(id) ON DELETE CASCADE,
  papel_id uuid REFERENCES public.comissao_papeis(id) ON DELETE SET NULL,
  papel_nome text NOT NULL,
  natureza text NOT NULL,
  beneficiario_id uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
  base_valor numeric(14,2) NOT NULL DEFAULT 0,
  pct numeric(7,3) NOT NULL DEFAULT 0,
  valor numeric(14,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'prevista' CHECK (status IN ('prevista','a_pagar','paga')),
  pago_em date,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orcamento_comissoes_orc_idx ON public.orcamento_comissoes(orcamento_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.comissao_parametros, public.comissao_papeis, public.orcamento_comissoes TO authenticated;
GRANT ALL ON public.comissao_parametros, public.comissao_papeis, public.orcamento_comissoes TO service_role;

ALTER TABLE public.comissao_parametros ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comissao_papeis ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orcamento_comissoes ENABLE ROW LEVEL SECURITY;

-- Isolamento multiempresa: Master vê tudo; demais só a própria empresa.
CREATE OR REPLACE FUNCTION public.comissao_pode(_empresa uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.usuarios u
    LEFT JOIN public.perfil p ON p.id = u.perfil_id
    WHERE u.id = auth.uid()
      AND (u.empresa_id = _empresa OR p.ordem = 0)
  )
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['comissao_parametros','comissao_papeis','orcamento_comissoes'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_empresa', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.comissao_pode(empresa_id)) WITH CHECK (public.comissao_pode(empresa_id))', t || '_empresa', t);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
