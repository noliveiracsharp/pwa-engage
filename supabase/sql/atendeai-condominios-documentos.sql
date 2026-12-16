-- AtendeAI · Condomínios · Documentos do condomínio (pasta digital)
-- Rode no SQL Editor. Reaproveita o bucket privado 'cond-documentos'.

CREATE TABLE IF NOT EXISTS public.cond_documentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  categoria text NOT NULL DEFAULT 'outros',
  titulo text NOT NULL,
  descricao text,
  visibilidade text NOT NULL DEFAULT 'moradores'
    CHECK (visibilidade IN ('moradores','proprietarios','diretoria','gestao')),
  data_documento date,
  data_vencimento date,
  arquivo_path text NOT NULL,
  arquivo_nome text,
  arquivo_tipo text,
  arquivo_tamanho bigint,
  criado_por uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_documentos TO authenticated;
GRANT ALL ON public.cond_documentos TO service_role;
ALTER TABLE public.cond_documentos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cond_documentos_gestao ON public.cond_documentos;
CREATE POLICY cond_documentos_gestao ON public.cond_documentos FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));

CREATE INDEX IF NOT EXISTS cond_documentos_cond_idx ON public.cond_documentos(condominio_id, categoria);
CREATE INDEX IF NOT EXISTS cond_documentos_venc_idx ON public.cond_documentos(data_vencimento) WHERE data_vencimento IS NOT NULL;

-- Função filha para liberar a seção por perfil
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Documentos', '/condominios/documentos', 'FolderOpen', false, 6, true, p.id
  FROM (SELECT id FROM public.funcoes WHERE path = '/condominios' AND funcoes_pai_id IS NULL LIMIT 1) p
 WHERE NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = '/condominios/documentos');

NOTIFY pgrst, 'reload schema';
