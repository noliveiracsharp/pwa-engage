-- Ativação da Oferta: pedidos de compra por fornecedor, projeto na fila, avisos para a equipe e grupos de itens.
-- Idempotente. Rode no SQL Editor.

-- Oferta: marca quando as atividades de ativação foram concluídas (sem isso, o responsável recebe lembrete).
ALTER TABLE public.orcamentos ADD COLUMN IF NOT EXISTS ativacao_concluida_em timestamptz;

-- Pedidos de compra ligados à Oferta (caso o script de pedidos-oferta ainda não tenha sido rodado).
ALTER TABLE public.pedidos_compra ADD COLUMN IF NOT EXISTS orcamento_id uuid;

-- Projetos: vínculo com a Oferta e fila "Aguardando início".
ALTER TABLE public.projetos
  ADD COLUMN IF NOT EXISTS orcamento_id uuid,
  ADD COLUMN IF NOT EXISTS aguardando_inicio boolean NOT NULL DEFAULT false;

-- Cotação: grupo do item (ex.: "Material elétrico", "Controle de acesso") para vencedor por grupo.
ALTER TABLE public.cotacoes_itens ADD COLUMN IF NOT EXISTS grupo text;

-- Avisos entre colegas (sininho): cada usuário só lê os seus.
CREATE TABLE IF NOT EXISTS public.avisos_equipe (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid,
  usuario_id uuid NOT NULL,
  autor_id uuid,
  titulo text NOT NULL,
  texto text,
  link text,
  lido boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS avisos_equipe_usuario_idx ON public.avisos_equipe (usuario_id, lido, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.avisos_equipe TO authenticated;
GRANT ALL ON public.avisos_equipe TO service_role;
ALTER TABLE public.avisos_equipe ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "avisos_equipe_ver" ON public.avisos_equipe;
CREATE POLICY "avisos_equipe_ver" ON public.avisos_equipe
  FOR SELECT TO authenticated USING (usuario_id = auth.uid() OR autor_id = auth.uid());

DROP POLICY IF EXISTS "avisos_equipe_inserir" ON public.avisos_equipe;
CREATE POLICY "avisos_equipe_inserir" ON public.avisos_equipe
  FOR INSERT TO authenticated WITH CHECK (autor_id = auth.uid());

DROP POLICY IF EXISTS "avisos_equipe_marcar_lido" ON public.avisos_equipe;
CREATE POLICY "avisos_equipe_marcar_lido" ON public.avisos_equipe
  FOR UPDATE TO authenticated USING (usuario_id = auth.uid()) WITH CHECK (usuario_id = auth.uid());

NOTIFY pgrst, 'reload schema';
