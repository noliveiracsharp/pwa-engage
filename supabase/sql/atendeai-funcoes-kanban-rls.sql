-- Atende.ai — Permite salvar "Integração e Cards" do Kanban (tabela funcoes_kanban)
-- Master: qualquer quadro. Demais: só quadros (kanban_nome) da própria empresa.

GRANT SELECT, INSERT, UPDATE, DELETE ON public.funcoes_kanban TO authenticated;
GRANT ALL ON public.funcoes_kanban TO service_role;
ALTER TABLE public.funcoes_kanban ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "funcoes_kanban_acesso" ON public.funcoes_kanban;
CREATE POLICY "funcoes_kanban_acesso" ON public.funcoes_kanban
  FOR ALL TO authenticated
  USING (
    public.app_is_master() OR EXISTS (
      SELECT 1 FROM public.kanban_nome k
      WHERE k.id = funcoes_kanban.kanban_nome_id
        AND (k.empresa_id IS NULL OR k.empresa_id::text = public.app_usuario_empresa_id()::text)
    )
  )
  WITH CHECK (
    public.app_is_master() OR EXISTS (
      SELECT 1 FROM public.kanban_nome k
      WHERE k.id = funcoes_kanban.kanban_nome_id
        AND (k.empresa_id IS NULL OR k.empresa_id::text = public.app_usuario_empresa_id()::text)
    )
  );
