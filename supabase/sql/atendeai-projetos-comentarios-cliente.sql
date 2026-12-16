-- =====================================================================
-- Atende.ai — Projetos: comentários do cliente por tarefa + textos e
-- anexos das atividades no link público.
-- Rode este script inteiro no SQL Editor do Supabase.
-- =====================================================================

-- 1) Tarefa pública (aceita comentários do cliente)
ALTER TABLE public.projetos_tarefas ADD COLUMN IF NOT EXISTS comentarios_publicos boolean NOT NULL DEFAULT false;

-- 2) Comentários
CREATE TABLE IF NOT EXISTS public.projetos_tarefas_comentarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid REFERENCES public.empresas(id) ON DELETE CASCADE,
  tarefa_id uuid NOT NULL REFERENCES public.projetos_tarefas(id) ON DELETE CASCADE,
  autor_nome text NOT NULL,
  texto text NOT NULL CHECK (length(texto) BETWEEN 1 AND 4000),
  origem text NOT NULL DEFAULT 'equipe' CHECK (origem IN ('cliente','equipe')),
  criado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS projetos_tarefas_comentarios_tarefa_idx ON public.projetos_tarefas_comentarios(tarefa_id, created_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.projetos_tarefas_comentarios TO authenticated;
GRANT ALL ON public.projetos_tarefas_comentarios TO service_role;
ALTER TABLE public.projetos_tarefas_comentarios ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS projetos_tarefas_comentarios_empresa ON public.projetos_tarefas_comentarios;
CREATE POLICY projetos_tarefas_comentarios_empresa ON public.projetos_tarefas_comentarios
  FOR ALL TO authenticated
  USING (public.app_is_master() OR empresa_id = public.app_usuario_empresa_id())
  WITH CHECK (public.app_is_master() OR empresa_id = public.app_usuario_empresa_id());

-- empresa_id herdado da tarefa
CREATE OR REPLACE FUNCTION public.trg_comentario_empresa() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  SELECT empresa_id INTO NEW.empresa_id FROM public.projetos_tarefas WHERE id = NEW.tarefa_id;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_comentario_empresa ON public.projetos_tarefas_comentarios;
CREATE TRIGGER trg_comentario_empresa BEFORE INSERT ON public.projetos_tarefas_comentarios
  FOR EACH ROW EXECUTE FUNCTION public.trg_comentario_empresa();

-- 3) Cliente comenta pelo link (só em tarefa marcada como pública)
CREATE OR REPLACE FUNCTION public.compartilhado_comentar(p_token text, p_tarefa_id uuid, p_autor text, p_texto text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_proj public.projetos%ROWTYPE; v_tarefa public.projetos_tarefas%ROWTYPE; v_id uuid;
BEGIN
  IF coalesce(trim(p_autor),'') = '' OR coalesce(trim(p_texto),'') = '' THEN RAISE EXCEPTION 'Informe seu nome e o comentário.'; END IF;
  SELECT * INTO v_proj FROM public.projetos WHERE token_compartilhamento::text = p_token LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Link inválido.'; END IF;
  SELECT * INTO v_tarefa FROM public.projetos_tarefas WHERE id = p_tarefa_id AND projeto_id = v_proj.id;
  IF NOT FOUND OR NOT v_tarefa.comentarios_publicos THEN RAISE EXCEPTION 'Esta tarefa não aceita comentários.'; END IF;
  INSERT INTO public.projetos_tarefas_comentarios (tarefa_id, autor_nome, texto, origem)
  VALUES (p_tarefa_id, left(trim(p_autor), 120), left(trim(p_texto), 4000), 'cliente') RETURNING id INTO v_id;
  -- avisa gestor e responsáveis
  BEGIN
    INSERT INTO public.projetos_eventos (empresa_id, usuario_id, projeto_id, tipo, acao, descricao)
    SELECT v_tarefa.empresa_id, u, v_proj.id, 'comentario', 'comentou',
           left(trim(p_autor),120) || ' (cliente) comentou na tarefa "' || v_tarefa.nome || '": ' || left(trim(p_texto), 200)
    FROM (SELECT DISTINCT unnest(array_append(coalesce(v_tarefa.responsaveis,'{}'::uuid[]), v_proj.gestor_id)) AS u) x
    WHERE u IS NOT NULL;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN jsonb_build_object('id', v_id);
END $$;
GRANT EXECUTE ON FUNCTION public.compartilhado_comentar(text, uuid, text, text) TO anon, authenticated;

-- 4) Visão pública: + descrição e anexos das atividades, + comentários das tarefas públicas
CREATE OR REPLACE FUNCTION public.compartilhado_detalhes(p_token text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH p AS (SELECT * FROM public.projetos WHERE token_compartilhamento::text = p_token LIMIT 1)
  SELECT jsonb_build_object(
    'gestor', (SELECT jsonb_build_object('nome', u.nome, 'email', u.email) FROM p JOIN public.usuarios u ON u.id = p.gestor_id),
    'atividades', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', a.id, 'tarefa_id', a.tarefa_id, 'nome', a.nome, 'descricao', a.descricao, 'dt_inicio', a.dt_inicio, 'dt_fim', a.dt_fim,
        'prioridade', a.prioridade, 'progresso', a.progresso, 'situacao', a.situacao, 'ordem', a.ordem,
        'responsaveis', (SELECT COALESCE(jsonb_agg(u.nome), '[]'::jsonb) FROM public.usuarios u WHERE u.id = ANY(a.responsaveis)),
        'check_total', (SELECT count(*) FROM public.projetos_tarefas_checklists c WHERE c.atividade_id = a.id),
        'check_ok', (SELECT count(*) FROM public.projetos_tarefas_checklists c WHERE c.atividade_id = a.id
                      AND lower(to_jsonb(c)->>'concluido') IN ('true','1','concluída','concluida')),
        'anexos', (SELECT COALESCE(jsonb_agg(jsonb_build_object('nome', x.nome_arquivo, 'path', x.caminho_storage, 'tamanho', x.tamanho_bytes) ORDER BY x.dt_upload), '[]'::jsonb)
                     FROM public.projetos_tarefas_anexos x WHERE x.atividade_id = a.id)
      ) ORDER BY a.ordem, a.created_at)
      FROM public.projetos_atividades a
      JOIN public.projetos_tarefas t ON t.id = a.tarefa_id
      JOIN p ON t.projeto_id = p.id
    ), '[]'::jsonb),
    'comentarios', COALESCE((
      SELECT jsonb_object_agg(t.id::text, COALESCE((
        SELECT jsonb_agg(jsonb_build_object('autor', c.autor_nome, 'texto', c.texto, 'origem', c.origem, 'data', c.created_at) ORDER BY c.created_at)
        FROM public.projetos_tarefas_comentarios c WHERE c.tarefa_id = t.id), '[]'::jsonb))
      FROM public.projetos_tarefas t JOIN p ON t.projeto_id = p.id
      WHERE t.comentarios_publicos
    ), '{}'::jsonb)
  )
$$;
GRANT EXECUTE ON FUNCTION public.compartilhado_detalhes(text) TO anon, authenticated;

-- 5) Cliente pode abrir anexos de projetos com link compartilhado
DROP POLICY IF EXISTS projetos_anexos_link_publico ON storage.objects;
CREATE POLICY projetos_anexos_link_publico ON storage.objects
  FOR SELECT TO anon
  USING (bucket_id = 'projetos' AND EXISTS (
    SELECT 1 FROM public.projetos p
    WHERE p.id::text = (storage.foldername(name))[1] AND p.token_compartilhamento IS NOT NULL));

NOTIFY pgrst, 'reload schema';
