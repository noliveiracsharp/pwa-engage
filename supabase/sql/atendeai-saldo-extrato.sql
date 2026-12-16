-- Atende.ai — Saldo bancário em tempo real (rode no SQL Editor)
ALTER TABLE public.financeiro_contas_bancarias
  ADD COLUMN IF NOT EXISTS saldo_atual numeric(14,2),
  ADD COLUMN IF NOT EXISTS saldo_limite numeric(14,2),
  ADD COLUMN IF NOT EXISTS saldo_bloqueado numeric(14,2),
  ADD COLUMN IF NOT EXISTS saldo_consultado_em timestamptz,
  ADD COLUMN IF NOT EXISTS saldo_detalhes jsonb;
