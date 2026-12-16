-- Acesso aos quadros Kanban por PERFIL
CREATE TABLE IF NOT EXISTS public.perfil_kanban (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid,
  perfil_id uuid NOT NULL REFERENCES public.perfil(id) ON DELETE CASCADE,
  kanban_nome_id uuid NOT NULL REFERENCES public.kanban_nome(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (perfil_id, kanban_nome_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.perfil_kanban TO authenticated;
GRANT ALL ON public.perfil_kanban TO service_role;
ALTER TABLE public.perfil_kanban ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS perfil_kanban_rw ON public.perfil_kanban;
CREATE POLICY perfil_kanban_rw ON public.perfil_kanban FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM public.kanban_nome k WHERE k.id = kanban_nome_id))
WITH CHECK (EXISTS (SELECT 1 FROM public.kanban_nome k WHERE k.id = kanban_nome_id));

-- Migra vínculos antigos (usuario_kanban) agrupando pelo perfil do usuário
INSERT INTO public.perfil_kanban (empresa_id, perfil_id, kanban_nome_id)
SELECT DISTINCT k.empresa_id, u.perfil_id, uk.kanban_nome_id
FROM public.usuario_kanban uk
JOIN public.usuarios u ON u.id = uk.usuario_id
JOIN public.kanban_nome k ON k.id = uk.kanban_nome_id
WHERE u.perfil_id IS NOT NULL
ON CONFLICT DO NOTHING;
