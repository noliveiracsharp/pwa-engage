-- 1) SLA por etapa do Kanban
alter table public.kanban_etapas add column if not exists sla_horas numeric;

-- Hora em que o card entrou na etapa atual (gravada automaticamente ao mudar de etapa)
create or replace function public.tg_etapa_desde() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.etapa_desde := coalesce(new.etapa_desde, now());
  elsif new.kanban_etapa_id is distinct from old.kanban_etapa_id then
    new.etapa_desde := now();
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['atendimentos', 'orcamentos'] loop
    if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'kanban_etapa_id') then
      execute format('alter table public.%I add column if not exists etapa_desde timestamptz', t);
      execute format('update public.%I set etapa_desde = coalesce(etapa_desde, created_at, now()) where etapa_desde is null', t);
      execute format('drop trigger if exists trg_etapa_desde on public.%I', t);
      execute format('create trigger trg_etapa_desde before insert or update on public.%I for each row execute function public.tg_etapa_desde()', t);
    end if;
  end loop;
end $$;

-- 2) Limite de veículos por unidade (vazio = usa o padrão do condomínio)
alter table public.cond_unidades add column if not exists limite_veiculos integer check (limite_veiculos is null or limite_veiculos >= 0);

notify pgrst, 'reload schema';
