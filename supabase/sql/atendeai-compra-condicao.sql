-- Condição de pagamento ao fornecedor na Oferta (fluxo de caixa projetado)
alter table public.orcamentos
  add column if not exists compra_condicao jsonb not null default '{"modo":"espelhar"}'::jsonb,
  add column if not exists compra_parcelas jsonb not null default '[]'::jsonb;
notify pgrst, 'reload schema';
