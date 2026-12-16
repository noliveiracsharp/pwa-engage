-- Atende.ai — Feed "Atualizações para você" do Dashboard
CREATE TABLE IF NOT EXISTS public.projetos_eventos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid,
  usuario_id uuid NOT NULL,          -- quem foi citado
  autor_id uuid,                      -- quem fez a alteração
  projeto_id uuid,
  tipo text,
  acao text,
  descricao text NOT NULL,
  lido boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS projetos_eventos_usuario_idx ON public.projetos_eventos (usuario_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.projetos_eventos TO authenticated;
GRANT ALL ON public.projetos_eventos TO service_role;
ALTER TABLE public.projetos_eventos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "eventos_ver_proprios" ON public.projetos_eventos;
CREATE POLICY "eventos_ver_proprios" ON public.projetos_eventos
  FOR SELECT TO authenticated USING (usuario_id = auth.uid() OR autor_id = auth.uid());

DROP POLICY IF EXISTS "eventos_inserir" ON public.projetos_eventos;
CREATE POLICY "eventos_inserir" ON public.projetos_eventos
  FOR INSERT TO authenticated WITH CHECK (autor_id = auth.uid());

DROP POLICY IF EXISTS "eventos_marcar_lido" ON public.projetos_eventos;
CREATE POLICY "eventos_marcar_lido" ON public.projetos_eventos
  FOR UPDATE TO authenticated USING (usuario_id = auth.uid()) WITH CHECK (usuario_id = auth.uid());

NOTIFY pgrst, 'reload schema';
