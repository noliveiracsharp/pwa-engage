-- Atende.ai — Tarifas bancárias por conta (franquia mensal) e valor líquido nos títulos
ALTER TABLE public.financeiro_contas_bancarias
  ADD COLUMN IF NOT EXISTS tarifa_boleto_emissao numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tarifa_boleto_baixa   numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS franquia_boleto       integer       NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tarifa_pix            numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS franquia_pix          integer       NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gerar_despesa_tarifa  boolean       NOT NULL DEFAULT true;

ALTER TABLE public.financeiro_titulos
  ADD COLUMN IF NOT EXISTS tarifa_bancaria numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS valor_liquido   numeric(12,2);

NOTIFY pgrst, 'reload schema';
