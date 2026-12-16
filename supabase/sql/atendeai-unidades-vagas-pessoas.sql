-- Vagas (veículos) e pessoas (locação temporária) por unidade. Vazio = sem limite.
alter table public.cond_unidades add column if not exists limite_veiculos integer check (limite_veiculos is null or limite_veiculos >= 0);
alter table public.cond_unidades add column if not exists limite_pessoas integer check (limite_pessoas is null or limite_pessoas >= 0);

notify pgrst, 'reload schema';
