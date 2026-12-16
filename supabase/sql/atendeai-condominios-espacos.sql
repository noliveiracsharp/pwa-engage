-- AtendeAI · Condomínios · Espaços & Reservas (cadastro inicial)
BEGIN;
CREATE TABLE IF NOT EXISTS public.cond_espacos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nome text NOT NULL,
  ativo boolean NOT NULL DEFAULT true,
  permite_agendamento boolean NOT NULL DEFAULT true,
  capacidade_pessoas integer CHECK (capacidade_pessoas IS NULL OR capacidade_pessoas > 0),
  descricao text,
  fotos jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{url, legenda}] — a primeira é a capa
  ordem integer NOT NULL DEFAULT 0,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (condominio_id, nome)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_espacos TO authenticated;
GRANT ALL ON public.cond_espacos TO service_role;
ALTER TABLE public.cond_espacos ENABLE ROW LEVEL SECURITY;
-- Somente a administração (empresas visíveis/gestão) configura; Master acessa tudo.
DROP POLICY IF EXISTS cond_espacos_gestao ON public.cond_espacos;
CREATE POLICY cond_espacos_gestao ON public.cond_espacos FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));
-- Moradores apenas leem espaços ativos (para as futuras reservas).
DROP POLICY IF EXISTS cond_espacos_morador ON public.cond_espacos;
CREATE POLICY cond_espacos_morador ON public.cond_espacos FOR SELECT TO authenticated
  USING (ativo AND public.cond_morador_de(condominio_id));
CREATE INDEX IF NOT EXISTS cond_espacos_idx ON public.cond_espacos(condominio_id, ordem);

INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Espaços & Reservas', '/condominios/espacos', 'Trees', false, 11, true, p.id
  FROM (SELECT id FROM public.funcoes WHERE path = '/condominios' AND funcoes_pai_id IS NULL LIMIT 1) p
 WHERE NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = '/condominios/espacos');
COMMIT;
NOTIFY pgrst, 'reload schema';
