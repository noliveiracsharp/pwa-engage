-- Despesas operacionais da Oferta (alimentação, transporte, hospedagem...)
ALTER TABLE orcamentos ADD COLUMN IF NOT EXISTS despesas_operacionais jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE orcamentos ADD COLUMN IF NOT EXISTS total_despesas numeric(14,2) NOT NULL DEFAULT 0;
NOTIFY pgrst, 'reload schema';
