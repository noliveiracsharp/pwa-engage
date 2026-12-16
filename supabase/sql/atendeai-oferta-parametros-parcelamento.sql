-- Taxa de juros, custo operacional e markup próprios por Oferta.
-- Vazio (null) = usa o padrão de empresas_configuracao.
alter table public.orcamentos add column if not exists parametros_parcelamento jsonb;
notify pgrst, 'reload schema';
