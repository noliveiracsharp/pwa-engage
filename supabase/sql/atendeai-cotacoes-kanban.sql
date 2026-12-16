-- Atende.ai — novos status das Cotações de Compras (quadro Kanban + alçada)
-- Remove qualquer CHECK antigo de status em cotacoes e recria com a lista completa.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.cotacoes'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.cotacoes DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.cotacoes ADD CONSTRAINT cotacoes_status_check CHECK (status IN (
  'pendente','em_cotacao','cotado','aguardando_aprovacao','aprovado','pedido_gerado','reprovado','cancelado'
));

CREATE INDEX IF NOT EXISTS cotacoes_status_idx ON public.cotacoes (empresa_id, status);
