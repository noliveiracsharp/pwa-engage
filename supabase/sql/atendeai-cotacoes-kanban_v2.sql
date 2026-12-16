-- Atende.ai — Cotações no Kanban (v2: converte enum cotacao_status em TEXT + CHECK)
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.cotacoes'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP EXECUTE format('ALTER TABLE public.cotacoes DROP CONSTRAINT IF EXISTS %I', r.conname); END LOOP;
END $$;
ALTER TABLE public.cotacoes ALTER COLUMN status DROP DEFAULT;
ALTER TABLE public.cotacoes ALTER COLUMN status TYPE text USING status::text;
ALTER TABLE public.cotacoes ALTER COLUMN status SET DEFAULT 'pendente';
ALTER TABLE public.cotacoes ADD CONSTRAINT cotacoes_status_check CHECK (status IN (
  'pendente','em_cotacao','cotado','aguardando_aprovacao','aprovado','pedido_gerado','reprovado','cancelado'));
CREATE INDEX IF NOT EXISTS cotacoes_status_idx ON public.cotacoes (empresa_id, status);

-- Aviso em tempo real no sino dos aprovadores
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.cotacoes;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
