-- Atende.ai — Reuniões (agenda no Planner + convites + sala de vídeo)
BEGIN;
CREATE TABLE IF NOT EXISTS public.reunioes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  criado_por uuid NOT NULL,
  titulo text NOT NULL,
  pauta text,
  inicio timestamptz NOT NULL,
  duracao_min integer NOT NULL DEFAULT 60,
  sala text NOT NULL UNIQUE,
  video boolean NOT NULL DEFAULT true,
  participantes uuid[] NOT NULL DEFAULT '{}',
  convidados jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{nome, email, telefone}]
  cancelada boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reunioes_empresa_inicio_idx ON public.reunioes(empresa_id, inicio);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.reunioes TO authenticated;
GRANT ALL ON public.reunioes TO service_role;
ALTER TABLE public.reunioes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS reunioes_sel ON public.reunioes;
DROP POLICY IF EXISTS reunioes_ins ON public.reunioes;
DROP POLICY IF EXISTS reunioes_upd ON public.reunioes;
DROP POLICY IF EXISTS reunioes_del ON public.reunioes;
CREATE POLICY reunioes_sel ON public.reunioes FOR SELECT TO authenticated USING (empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY reunioes_ins ON public.reunioes FOR INSERT TO authenticated WITH CHECK (empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY reunioes_upd ON public.reunioes FOR UPDATE TO authenticated USING (empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY reunioes_del ON public.reunioes FOR DELETE TO authenticated USING (empresa_id::text = public.app_usuario_empresa_id()::text);
COMMIT;
