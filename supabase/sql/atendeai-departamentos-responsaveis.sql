-- Atende.ai — Departamentos de usuários + vários responsáveis por tarefa

-- 1) Departamentos
CREATE TABLE IF NOT EXISTS public.usuarios_departamentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid REFERENCES public.empresas(id) ON DELETE CASCADE,
  descricao text NOT NULL,
  status boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.usuarios_departamentos TO authenticated;
GRANT ALL ON public.usuarios_departamentos TO service_role;
ALTER TABLE public.usuarios_departamentos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "departamentos_empresa" ON public.usuarios_departamentos;
CREATE POLICY "departamentos_empresa" ON public.usuarios_departamentos FOR ALL TO authenticated
  USING (public.app_is_master() OR empresa_id::text = public.app_usuario_empresa_id()::text)
  WITH CHECK (public.app_is_master() OR empresa_id::text = public.app_usuario_empresa_id()::text);

ALTER TABLE public.usuarios
  ADD COLUMN IF NOT EXISTS departamento_id uuid REFERENCES public.usuarios_departamentos(id) ON DELETE SET NULL;

-- 2) Vários responsáveis por tarefa
ALTER TABLE public.projetos_tarefas ADD COLUMN IF NOT EXISTS responsaveis uuid[] NOT NULL DEFAULT '{}';
UPDATE public.projetos_tarefas SET responsaveis = ARRAY[usuario_id]
  WHERE usuario_id IS NOT NULL AND (responsaveis IS NULL OR cardinality(responsaveis) = 0);
-- (se a coluna antiga se chamar responsavel_id, troque usuario_id acima)

-- 3) Página do cliente: nomes e departamentos dos responsáveis (somente do projeto do link)
CREATE OR REPLACE FUNCTION public.compartilhado_responsaveis(p_token text)
RETURNS TABLE (id uuid, nome text, departamento text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT u.id, u.nome::text, d.descricao
  FROM public.projetos p
  JOIN public.projetos_tarefas t ON t.projeto_id = p.id
  JOIN public.usuarios u ON u.id = ANY(t.responsaveis)
  LEFT JOIN public.usuarios_departamentos d ON d.id = u.departamento_id
  WHERE p.token_compartilhamento::text = p_token
$$;
GRANT EXECUTE ON FUNCTION public.compartilhado_responsaveis(text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
