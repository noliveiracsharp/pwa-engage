-- Atende.ai — Workflow de aprovação de Ofertas + alçadas em Funções
-- Rodar no SQL Editor do Supabase. Idempotente.

-- 1) Configuração do workflow por empresa
CREATE TABLE IF NOT EXISTS public.ofertas_workflow_config (
  empresa_id uuid PRIMARY KEY REFERENCES public.empresas(id) ON DELETE CASCADE,
  ativo boolean NOT NULL DEFAULT false,
  aprovador_principal_id uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
  aprovadores_adicionais jsonb NOT NULL DEFAULT '[]'::jsonb,
  regra_quorum text NOT NULL DEFAULT 'principal'
    CHECK (regra_quorum IN ('principal','principal_mais_um','todos')),
  valor_minimo numeric(14,2) NOT NULL DEFAULT 0 CHECK (valor_minimo >= 0),
  margem_minima numeric(7,2) NOT NULL DEFAULT 0 CHECK (margem_minima >= 0),
  desconto_maximo numeric(7,2) NOT NULL DEFAULT 0 CHECK (desconto_maximo >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wfo_principal_obrigatorio CHECK (NOT ativo OR aprovador_principal_id IS NOT NULL)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ofertas_workflow_config TO authenticated;
GRANT ALL ON public.ofertas_workflow_config TO service_role;
ALTER TABLE public.ofertas_workflow_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wfo_cfg_empresa ON public.ofertas_workflow_config;
CREATE POLICY wfo_cfg_empresa ON public.ofertas_workflow_config
  FOR ALL TO authenticated
  USING (empresa_id = public.app_usuario_empresa_id())
  WITH CHECK (empresa_id = public.app_usuario_empresa_id());

-- 2) Votos (histórico imutável)
CREATE TABLE IF NOT EXISTS public.orcamento_aprovacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  orcamento_id uuid NOT NULL REFERENCES public.orcamentos(id) ON DELETE CASCADE,
  usuario_id uuid NOT NULL REFERENCES public.usuarios(id),
  status text NOT NULL CHECK (status IN ('aprovado','rejeitado')),
  justificativa text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT orc_rejeicao_justificada CHECK (status <> 'rejeitado' OR length(trim(coalesce(justificativa,''))) > 0)
);
CREATE INDEX IF NOT EXISTS orcamento_aprovacoes_orc_idx ON public.orcamento_aprovacoes(orcamento_id, created_at);
GRANT SELECT, INSERT ON public.orcamento_aprovacoes TO authenticated;
GRANT ALL ON public.orcamento_aprovacoes TO service_role;
ALTER TABLE public.orcamento_aprovacoes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS orc_aprov_ler ON public.orcamento_aprovacoes;
CREATE POLICY orc_aprov_ler ON public.orcamento_aprovacoes
  FOR SELECT TO authenticated USING (empresa_id = public.app_usuario_empresa_id());
DROP POLICY IF EXISTS orc_aprov_votar ON public.orcamento_aprovacoes;
CREATE POLICY orc_aprov_votar ON public.orcamento_aprovacoes
  FOR INSERT TO authenticated
  WITH CHECK (
    empresa_id = public.app_usuario_empresa_id()
    AND EXISTS (SELECT 1 FROM public.usuarios u
      WHERE u.id = orcamento_aprovacoes.usuario_id AND lower(u.email) = lower(auth.jwt() ->> 'email'))
    AND EXISTS (SELECT 1 FROM public.ofertas_workflow_config c
      WHERE c.empresa_id = orcamento_aprovacoes.empresa_id AND c.ativo
        AND (c.aprovador_principal_id = orcamento_aprovacoes.usuario_id
             OR c.aprovadores_adicionais ? orcamento_aprovacoes.usuario_id::text))
  );

-- 3) Situação da aprovação gravada na Oferta (bloqueia proposta/minuta/ativação)
ALTER TABLE public.orcamentos ADD COLUMN IF NOT EXISTS aprovacao_status text;

-- 4) Alçadas em Funções (filhas, fora do menu). Permissões iniciais copiadas da tela pai
--    para não mudar nada hoje; ajuste por perfil em Funções/Perfis.
DO $$
DECLARE r record; pai uuid; nova uuid;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('/orcamentos', '/orcamentos/estrategico', 'Ofertas — Dados estratégicos (custo, lucro e margem)'),
    ('/orcamentos', '/orcamentos/workflow',    'Ofertas — Workflow de aprovação'),
    ('/cotacoes',   '/cotacoes/workflow',      'Cotações — Workflow de aprovação')
  ) AS t(pai_path, path, descricao)
  LOOP
    SELECT id INTO pai FROM public.funcoes WHERE path = r.pai_path AND funcoes_pai_id IS NULL LIMIT 1;
    CONTINUE WHEN pai IS NULL;
    INSERT INTO public.funcoes (descricao, path, funcoes_pai_id, menu_ativo, status, ordem)
    SELECT r.descricao, r.path, pai, false, true, 90
    WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = r.path);
    SELECT id INTO nova FROM public.funcoes WHERE path = r.path LIMIT 1;
    INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
    SELECT m.perfil_id, nova, m.can_read, m.can_create, m.can_update, m.can_delete
    FROM public.menu m WHERE m.funcoes_id = pai
      AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = nova);
  END LOOP;
END $$;

SELECT f.path, f.descricao, count(m.*) AS perfis
FROM public.funcoes f LEFT JOIN public.menu m ON m.funcoes_id = f.id
WHERE f.path IN ('/orcamentos/estrategico','/orcamentos/workflow','/cotacoes/workflow')
GROUP BY 1,2 ORDER BY 1;
