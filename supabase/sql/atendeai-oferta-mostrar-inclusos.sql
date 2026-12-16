-- Oferta: opção para mostrar ao cliente os valores dos itens inclusos
alter table public.orcamentos
  add column if not exists mostrar_valores_inclusos boolean not null default false;
notify pgrst, 'reload schema';
