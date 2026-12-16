-- =====================================================================
-- Atende.ai — Projetos: Projeto (Gestor) -> Tarefas -> Atividades -> Checklist
-- Rode este script inteiro no SQL Editor do Supabase.
-- =====================================================================

-- 1) Gestor do projeto
ALTER TABLE public.projetos ADD COLUMN IF NOT EXISTS gestor_id uuid REFERENCES public.usuarios(id) ON DELETE SET NULL;

-- 2) Atividades
CREATE TABLE IF NOT EXISTS public.projetos_atividades (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid,
  tarefa_id uuid NOT NULL REFERENCES public.projetos_tarefas(id) ON DELETE CASCADE,
  nome text NOT NULL,
  descricao text,
  dt_inicio date,
  dt_fim date,
  responsaveis uuid[] NOT NULL DEFAULT '{}',
  prioridade text NOT NULL DEFAULT 'Normal',
  progresso numeric(5,2) NOT NULL DEFAULT 0 CHECK (progresso >= 0 AND progresso <= 100),
  situacao text NOT NULL DEFAULT 'Em andamento',
  ordem integer NOT NULL DEFAULT 0,
  alterado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS projetos_atividades_tarefa_idx ON public.projetos_atividades(tarefa_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.projetos_atividades TO authenticated;
GRANT ALL ON public.projetos_atividades TO service_role;
ALTER TABLE public.projetos_atividades ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS projetos_atividades_empresa ON public.projetos_atividades;
CREATE POLICY projetos_atividades_empresa ON public.projetos_atividades
  FOR ALL TO authenticated
  USING (public.app_is_master() OR empresa_id = public.app_usuario_empresa_id())
  WITH CHECK (public.app_is_master() OR empresa_id = public.app_usuario_empresa_id());

-- 3) Dependências entre atividades
CREATE TABLE IF NOT EXISTS public.projetos_atividades_dependencias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid,
  atividade_id uuid NOT NULL REFERENCES public.projetos_atividades(id) ON DELETE CASCADE,
  depende_de_id uuid NOT NULL REFERENCES public.projetos_atividades(id) ON DELETE CASCADE,
  alterado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (atividade_id, depende_de_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.projetos_atividades_dependencias TO authenticated;
GRANT ALL ON public.projetos_atividades_dependencias TO service_role;
ALTER TABLE public.projetos_atividades_dependencias ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS projetos_atividades_dep_empresa ON public.projetos_atividades_dependencias;
CREATE POLICY projetos_atividades_dep_empresa ON public.projetos_atividades_dependencias
  FOR ALL TO authenticated
  USING (public.app_is_master() OR empresa_id = public.app_usuario_empresa_id())
  WITH CHECK (public.app_is_master() OR empresa_id = public.app_usuario_empresa_id());

-- 4) Checklist e anexos passam a pertencer à atividade
ALTER TABLE public.projetos_tarefas_checklists ADD COLUMN IF NOT EXISTS atividade_id uuid REFERENCES public.projetos_atividades(id) ON DELETE CASCADE;
ALTER TABLE public.projetos_tarefas_anexos     ADD COLUMN IF NOT EXISTS atividade_id uuid REFERENCES public.projetos_atividades(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS projetos_check_atividade_idx ON public.projetos_tarefas_checklists(atividade_id);
CREATE INDEX IF NOT EXISTS projetos_anexo_atividade_idx ON public.projetos_tarefas_anexos(atividade_id);

-- 5) Migração: tarefas antigas com checklist/anexos ganham uma atividade com o mesmo nome
DO $$
DECLARE
  ck_col text; ax_col text; t_nome text; r record; nova uuid;
BEGIN
  SELECT column_name INTO ck_col FROM information_schema.columns
   WHERE table_schema='public' AND table_name='projetos_tarefas_checklists'
     AND column_name IN ('tarefa_id','projetos_tarefas_id','projeto_tarefa_id') LIMIT 1;
  SELECT column_name INTO ax_col FROM information_schema.columns
   WHERE table_schema='public' AND table_name='projetos_tarefas_anexos'
     AND column_name IN ('tarefa_id','projetos_tarefas_id','projeto_tarefa_id') LIMIT 1;
  SELECT column_name INTO t_nome FROM information_schema.columns
   WHERE table_schema='public' AND table_name='projetos_tarefas'
     AND column_name IN ('nome','titulo','descricao') ORDER BY array_position(ARRAY['nome','titulo','descricao'], column_name::text) LIMIT 1;
  IF ck_col IS NULL OR t_nome IS NULL THEN RETURN; END IF;

  FOR r IN EXECUTE format(
    'SELECT t.id, t.empresa_id, t.%1$I::text AS nome, t.dt_inicio, t.dt_fim, COALESCE(t.responsaveis, ''{}'') AS resp,
            COALESCE(t.prioridade, ''Normal'') AS prio, COALESCE(t.progresso, 0) AS prog
       FROM public.projetos_tarefas t
      WHERE NOT EXISTS (SELECT 1 FROM public.projetos_atividades a WHERE a.tarefa_id = t.id)
        AND (EXISTS (SELECT 1 FROM public.projetos_tarefas_checklists c WHERE c.%2$I = t.id AND c.atividade_id IS NULL)
          %3$s)', t_nome, ck_col,
    CASE WHEN ax_col IS NULL THEN '' ELSE format('OR EXISTS (SELECT 1 FROM public.projetos_tarefas_anexos x WHERE x.%I = t.id AND x.atividade_id IS NULL)', ax_col) END)
  LOOP
    INSERT INTO public.projetos_atividades (empresa_id, tarefa_id, nome, dt_inicio, dt_fim, responsaveis, prioridade, progresso, situacao)
    VALUES (r.empresa_id, r.id, COALESCE(r.nome, 'Atividade'), r.dt_inicio, r.dt_fim, r.resp, r.prio, r.prog,
            CASE WHEN r.prog >= 100 THEN 'Concluída' ELSE 'Em andamento' END)
    RETURNING id INTO nova;
    EXECUTE format('UPDATE public.projetos_tarefas_checklists SET atividade_id = $1 WHERE %I = $2 AND atividade_id IS NULL', ck_col) USING nova, r.id;
    IF ax_col IS NOT NULL THEN
      EXECUTE format('UPDATE public.projetos_tarefas_anexos SET atividade_id = $1 WHERE %I = $2 AND atividade_id IS NULL', ax_col) USING nova, r.id;
    END IF;
  END LOOP;
END $$;

-- 6) Visão pública do cliente: gestor + atividades (somente leitura, por token)
CREATE OR REPLACE FUNCTION public.compartilhado_detalhes(p_token text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH p AS (SELECT * FROM public.projetos WHERE token_compartilhamento::text = p_token LIMIT 1)
  SELECT jsonb_build_object(
    'gestor', (SELECT jsonb_build_object('nome', u.nome, 'email', u.email) FROM p JOIN public.usuarios u ON u.id = p.gestor_id),
    'atividades', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', a.id, 'tarefa_id', a.tarefa_id, 'nome', a.nome, 'dt_inicio', a.dt_inicio, 'dt_fim', a.dt_fim,
        'prioridade', a.prioridade, 'progresso', a.progresso, 'situacao', a.situacao, 'ordem', a.ordem,
        'responsaveis', (SELECT COALESCE(jsonb_agg(u.nome), '[]'::jsonb) FROM public.usuarios u WHERE u.id = ANY(a.responsaveis)),
        'check_total', (SELECT count(*) FROM public.projetos_tarefas_checklists c WHERE c.atividade_id = a.id),
        'check_ok', (SELECT count(*) FROM public.projetos_tarefas_checklists c WHERE c.atividade_id = a.id
                      AND lower(to_jsonb(c)->>'concluido') IN ('true','1','concluída','concluida'))
      ) ORDER BY a.ordem, a.created_at)
      FROM public.projetos_atividades a
      JOIN public.projetos_tarefas t ON t.id = a.tarefa_id
      JOIN p ON t.projeto_id = p.id
    ), '[]'::jsonb)
  )
$$;
GRANT EXECUTE ON FUNCTION public.compartilhado_detalhes(text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
