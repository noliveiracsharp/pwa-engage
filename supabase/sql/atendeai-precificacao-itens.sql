-- Parâmetros de precificação por empresa (Produtos x Serviços)
ALTER TABLE public.empresas_configuracao
  ADD COLUMN IF NOT EXISTS margem_produto numeric(7,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS imposto_produto numeric(7,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS margem_servico numeric(7,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS imposto_servico numeric(7,2) DEFAULT 0;
