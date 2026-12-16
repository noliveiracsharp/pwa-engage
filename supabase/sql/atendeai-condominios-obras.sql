-- AtendeAI · Condomínios · Gestão de Obras (obra → fases → atividades + fotos)
BEGIN;
CREATE TABLE IF NOT EXISTS public.cond_obras (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  titulo text NOT NULL,
  observacao text,
  aviso text,                                   -- recado para moradores (ex.: interdição)
  status text NOT NULL DEFAULT 'planejada' CHECK (status IN ('planejada','andamento','suspensa','concluida')),
  data_inicio date,
  data_fim date,
  custo_previsto numeric(14,2),
  visivel_moradores boolean NOT NULL DEFAULT false,
  mostrar_custo boolean NOT NULL DEFAULT false,
  criado_por uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.cond_obras_fases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  obra_id uuid NOT NULL REFERENCES public.cond_obras(id) ON DELETE CASCADE,
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nome text NOT NULL,
  ordem integer NOT NULL DEFAULT 1,
  data_inicio date,
  data_fim date,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.cond_obras_atividades (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fase_id uuid NOT NULL REFERENCES public.cond_obras_fases(id) ON DELETE CASCADE,
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  descricao text NOT NULL,
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','andamento','bloqueada','concluida')),
  responsavel text,
  data_inicio date,
  data_fim date,
  percentual numeric(5,2) NOT NULL DEFAULT 0 CHECK (percentual BETWEEN 0 AND 100),
  custo numeric(14,2),
  ordem integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.cond_obras_fotos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  obra_id uuid NOT NULL REFERENCES public.cond_obras(id) ON DELETE CASCADE,
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  url text NOT NULL,
  legenda text,
  momento text NOT NULL DEFAULT 'durante' CHECK (momento IN ('antes','durante','depois')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cond_obras_idx ON public.cond_obras(condominio_id);
CREATE INDEX IF NOT EXISTS cond_obras_fases_idx ON public.cond_obras_fases(obra_id, ordem);
CREATE INDEX IF NOT EXISTS cond_obras_ativ_idx ON public.cond_obras_atividades(fase_id, ordem);
CREATE INDEX IF NOT EXISTS cond_obras_fotos_idx ON public.cond_obras_fotos(obra_id);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['cond_obras','cond_obras_fases','cond_obras_atividades','cond_obras_fotos'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_gestao', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated
      USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
      WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))', t || '_gestao', t);
  END LOOP;
END $$;

-- Visão do morador: só obras públicas; custos saem nulos quando a obra não autoriza.
CREATE OR REPLACE FUNCTION public.cond_obras_moradores(p_condominio uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', o.id, 'titulo', o.titulo, 'observacao', o.observacao, 'aviso', o.aviso, 'status', o.status,
    'data_inicio', o.data_inicio, 'data_fim', o.data_fim, 'visivel_moradores', true, 'mostrar_custo', o.mostrar_custo,
    'custo_previsto', CASE WHEN o.mostrar_custo THEN o.custo_previsto END,
    'fases', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', f.id, 'obra_id', f.obra_id, 'nome', f.nome, 'ordem', f.ordem,
                'data_inicio', f.data_inicio, 'data_fim', f.data_fim,
                'atividades', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', a.id, 'fase_id', a.fase_id, 'descricao', a.descricao,
                    'status', a.status, 'responsavel', a.responsavel, 'data_inicio', a.data_inicio, 'data_fim', a.data_fim,
                    'percentual', a.percentual, 'ordem', a.ordem, 'custo', CASE WHEN o.mostrar_custo THEN a.custo END) ORDER BY a.ordem, a.created_at), '[]'::jsonb)
                  FROM public.cond_obras_atividades a WHERE a.fase_id = f.id)) ORDER BY f.ordem, f.created_at), '[]'::jsonb)
              FROM public.cond_obras_fases f WHERE f.obra_id = o.id),
    'fotos', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'obra_id', p.obra_id, 'url', p.url, 'legenda', p.legenda, 'momento', p.momento, 'created_at', p.created_at) ORDER BY p.created_at), '[]'::jsonb)
              FROM public.cond_obras_fotos p WHERE p.obra_id = o.id)
  ) ORDER BY o.data_inicio DESC NULLS LAST), '[]'::jsonb)
  FROM public.cond_obras o
  WHERE o.condominio_id = p_condominio AND o.visivel_moradores
    AND (public.app_is_master()
      OR p_condominio IN (SELECT public.cond_empresas_visiveis())
      OR EXISTS (SELECT 1 FROM public.cond_unidades un
                   JOIN public.cond_unidades_vinculos v ON v.cond_unidade_id = un.id
                  WHERE un.condominio_id = p_condominio AND v.usuario_id = auth.uid()
                    AND COALESCE(v.status, true) AND NOT COALESCE(v.arquivado, false)
                    AND (v.data_fim IS NULL OR v.data_fim >= CURRENT_DATE)))
$$;
REVOKE ALL ON FUNCTION public.cond_obras_moradores(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.cond_obras_moradores(uuid) TO authenticated;

INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Obras', '/condominios/obras', 'HardHat', false, 14, true, p.id
  FROM (SELECT id FROM public.funcoes WHERE path = '/condominios' AND funcoes_pai_id IS NULL LIMIT 1) p
 WHERE NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = '/condominios/obras');
COMMIT;
NOTIFY pgrst, 'reload schema';
