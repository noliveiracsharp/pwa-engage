-- AtendeAI · Condomínios · Categorias de documentos por condomínio
-- Rode no SQL Editor. Condomínios sem linhas continuam usando a lista padrão.

CREATE TABLE IF NOT EXISTS public.cond_documentos_categorias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  codigo text NOT NULL,
  descricao text NOT NULL,
  controla_vencimento boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (condominio_id, codigo)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_documentos_categorias TO authenticated;
GRANT ALL ON public.cond_documentos_categorias TO service_role;
ALTER TABLE public.cond_documentos_categorias ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cond_documentos_categorias_gestao ON public.cond_documentos_categorias;
CREATE POLICY cond_documentos_categorias_gestao ON public.cond_documentos_categorias FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));

NOTIFY pgrst, 'reload schema';
