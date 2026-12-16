-- Itens "Incluso / apenas conferência" nas Ofertas
alter table public.orcamento_itens add column if not exists incluso boolean not null default false;
notify pgrst, 'reload schema';
