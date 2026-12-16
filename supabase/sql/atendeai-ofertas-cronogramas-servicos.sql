-- Ofertas: serviço avulso com início de cobrança e cronograma próprio
alter table public.orcamento_itens add column if not exists parcelas_faturamento integer;
alter table public.orcamentos add column if not exists parcelas_servicos jsonb;
notify pgrst, 'reload schema';
