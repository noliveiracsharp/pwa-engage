-- Preventiva por cliente: roteiro de equipamentos + checklist de cada um
alter table public.manutencao_planos add column if not exists itens jsonb not null default '[]'::jsonb;
notify pgrst, 'reload schema';
