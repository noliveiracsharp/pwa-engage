-- Atende.ai — Radar de Leads (SDR). Idempotente. Tudo ancorado em empresa_id.
BEGIN;

CREATE TABLE IF NOT EXISTS public.sdr_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  nome text NOT NULL,
  segmento text,
  telefone text,
  whatsapp text,
  email text,
  site text,
  endereco text,
  cidade text,
  uf text,
  cnpj text,
  razao_social text,
  atividade text,
  socios jsonb DEFAULT '[]'::jsonb,
  origem text DEFAULT 'radar',
  origem_ref text,
  status text NOT NULL DEFAULT 'novo', -- novo | contatado | qualificado | convertido | descartado
  observacoes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS sdr_leads_empresa_ref ON public.sdr_leads (empresa_id, origem_ref) WHERE origem_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS sdr_leads_empresa_status ON public.sdr_leads (empresa_id, status);

CREATE TABLE IF NOT EXISTS public.sdr_config (
  empresa_id uuid PRIMARY KEY,
  nome_agente text DEFAULT 'SDR',
  nicho_foco text,
  limite_diario int DEFAULT 30,
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.sdr_leads TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sdr_config TO authenticated;
GRANT ALL ON public.sdr_leads TO service_role;
GRANT ALL ON public.sdr_config TO service_role;

ALTER TABLE public.sdr_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sdr_config ENABLE ROW LEVEL SECURITY;

-- Mesma regra das demais tabelas: empresas que o usuário pode ler.
DROP POLICY IF EXISTS sdr_leads_empresa ON public.sdr_leads;
CREATE POLICY sdr_leads_empresa ON public.sdr_leads FOR ALL TO authenticated
  USING ((empresa_id = ANY (public.app_empresas_leitura()) OR empresa_id::text = public.app_usuario_empresa_id()::text))
  WITH CHECK ((empresa_id = ANY (public.app_empresas_leitura()) OR empresa_id::text = public.app_usuario_empresa_id()::text));
DROP POLICY IF EXISTS sdr_config_empresa ON public.sdr_config;
CREATE POLICY sdr_config_empresa ON public.sdr_config FOR ALL TO authenticated
  USING ((empresa_id = ANY (public.app_empresas_leitura()) OR empresa_id::text = public.app_usuario_empresa_id()::text))
  WITH CHECK ((empresa_id = ANY (public.app_empresas_leitura()) OR empresa_id::text = public.app_usuario_empresa_id()::text));

-- Tela no menu (Funções) — cada perfil herda a permissão que já tem em /pessoas.
INSERT INTO public.funcoes (descricao, path, menu_ativo, status, ordem)
SELECT 'Radar de Leads (SDR)', '/sdr', true, true, 50
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/sdr');

INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
SELECT m.perfil_id, f.id, m.can_read, m.can_create, m.can_update, m.can_delete
FROM public.menu m
JOIN public.funcoes p ON p.id = m.funcoes_id AND p.path = '/pessoas'
CROSS JOIN public.funcoes f
WHERE f.path = '/sdr'
  AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = f.id);

COMMIT;
NOTIFY pgrst, 'reload schema';
