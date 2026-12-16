-- Atende.ai — Reembolsos, Prestação de Contas e Cartões Corporativos
BEGIN;

CREATE TABLE IF NOT EXISTS public.despesas_cartoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  descricao text NOT NULL,
  bandeira text,
  final4 varchar(4),
  portador_id uuid,
  limite_mensal numeric(14,2) NOT NULL DEFAULT 0,
  dia_fechamento int,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.despesas_lancamentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  usuario_id uuid,
  data date NOT NULL DEFAULT current_date,
  estabelecimento text,
  cnpj varchar(14),
  categoria text NOT NULL DEFAULT 'outros',
  valor numeric(14,2) NOT NULL DEFAULT 0,
  modalidade text NOT NULL DEFAULT 'reembolso' CHECK (modalidade IN ('reembolso', 'cartao')),
  cartao_id uuid REFERENCES public.despesas_cartoes(id) ON DELETE SET NULL,
  comprovante text,
  observacao text,
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'aprovado', 'reprovado')),
  motivo text,
  aprovado_por uuid,
  aprovado_em timestamptz,
  titulo_id uuid REFERENCES public.financeiro_titulos(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS desp_lanc_empresa_idx ON public.despesas_lancamentos(empresa_id, data);
CREATE INDEX IF NOT EXISTS desp_lanc_cartao_idx ON public.despesas_lancamentos(cartao_id, data);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.despesas_cartoes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.despesas_lancamentos TO authenticated;
GRANT ALL ON public.despesas_cartoes TO service_role;
GRANT ALL ON public.despesas_lancamentos TO service_role;

ALTER TABLE public.despesas_cartoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.despesas_lancamentos ENABLE ROW LEVEL SECURITY;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['despesas_cartoes', 'despesas_lancamentos'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %1$s_sel ON public.%1$s', t);
    EXECUTE format('DROP POLICY IF EXISTS %1$s_ins ON public.%1$s', t);
    EXECUTE format('DROP POLICY IF EXISTS %1$s_upd ON public.%1$s', t);
    EXECUTE format('DROP POLICY IF EXISTS %1$s_del ON public.%1$s', t);
    EXECUTE format('CREATE POLICY %1$s_sel ON public.%1$s FOR SELECT TO authenticated USING (empresa_id = ANY (public.app_empresas_leitura()) OR empresa_id::text = public.app_usuario_empresa_id()::text)', t);
    EXECUTE format('CREATE POLICY %1$s_ins ON public.%1$s FOR INSERT TO authenticated WITH CHECK (empresa_id::text = public.app_usuario_empresa_id()::text)', t);
    EXECUTE format('CREATE POLICY %1$s_upd ON public.%1$s FOR UPDATE TO authenticated USING (empresa_id::text = public.app_usuario_empresa_id()::text)', t);
    EXECUTE format('CREATE POLICY %1$s_del ON public.%1$s FOR DELETE TO authenticated USING (empresa_id::text = public.app_usuario_empresa_id()::text)', t);
  END LOOP;
END $$;

-- Financeiro passa a aceitar títulos de reembolso
ALTER TABLE public.financeiro_titulos DROP CONSTRAINT IF EXISTS financeiro_titulos_origem_tipo_check;
ALTER TABLE public.financeiro_titulos ADD CONSTRAINT financeiro_titulos_origem_tipo_check
  CHECK (origem_tipo IN ('manual', 'oferta', 'pedido', 'despesa', 'comissao', 'reembolso'));

-- Menu "Reembolsos" (raiz), liberado aos perfis que já gerenciam /financeiro
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Reembolsos', '/reembolsos', 'receipt', true, 51, true, NULL
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/reembolsos');

INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
SELECT m.perfil_id, f.id, m.can_read, m.can_create, m.can_update, m.can_delete
FROM public.menu m
JOIN public.funcoes p ON p.id = m.funcoes_id AND p.path = '/financeiro'
CROSS JOIN (SELECT id FROM public.funcoes WHERE path = '/reembolsos') f
WHERE NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = f.id);

COMMIT;
NOTIFY pgrst, 'reload schema';
