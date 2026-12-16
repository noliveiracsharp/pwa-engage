-- Atende.ai — CRM Fase 2: Linha do tempo da Oferta (notas + mudanças automáticas)
create table if not exists public.orcamento_interacoes (
  id uuid primary key default gen_random_uuid(),
  orcamento_id uuid not null references public.orcamentos(id) on delete cascade,
  empresa_id uuid,
  usuario_id uuid,
  tipo text not null default 'nota', -- nota | ligacao | reuniao | whatsapp | email | visita | etapa | situacao | sistema
  descricao text not null,
  created_at timestamptz not null default now()
);
create index if not exists orcamento_interacoes_orc_idx on public.orcamento_interacoes (orcamento_id, created_at desc);

alter table public.orcamento_interacoes enable row level security;
grant select, insert, delete on public.orcamento_interacoes to authenticated;

drop policy if exists "interacoes da empresa" on public.orcamento_interacoes;
create policy "interacoes da empresa" on public.orcamento_interacoes
  for all to authenticated
  using (exists (select 1 from public.orcamentos o where o.id = orcamento_id))
  with check (exists (select 1 from public.orcamentos o where o.id = orcamento_id));

-- Registra automaticamente mudança de situação, etapa e motivo de perda
create or replace function public.orcamento_log_mudancas() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_ant text; v_nova text;
begin
  if new.situacao is distinct from old.situacao then
    insert into orcamento_interacoes (orcamento_id, empresa_id, tipo, descricao)
    values (new.id, new.empresa_id, 'situacao',
      'Situação: ' || coalesce(old.situacao, '—') || ' → ' || coalesce(new.situacao, '—'));
  end if;
  if new.kanban_etapa_id is distinct from old.kanban_etapa_id then
    select descricao into v_ant from kanban_etapas where id = old.kanban_etapa_id;
    select descricao into v_nova from kanban_etapas where id = new.kanban_etapa_id;
    insert into orcamento_interacoes (orcamento_id, empresa_id, tipo, descricao)
    values (new.id, new.empresa_id, 'etapa',
      'Etapa: ' || coalesce(v_ant, '—') || ' → ' || coalesce(v_nova, '—'));
  end if;
  if new.motivo_perda is distinct from old.motivo_perda and new.motivo_perda is not null then
    insert into orcamento_interacoes (orcamento_id, empresa_id, tipo, descricao)
    values (new.id, new.empresa_id, 'sistema',
      'Motivo da perda: ' || new.motivo_perda || coalesce(' — ' || nullif(new.motivo_perda_obs, ''), ''));
  end if;
  return new;
end $$;

drop trigger if exists trg_orcamento_log_mudancas on public.orcamentos;
create trigger trg_orcamento_log_mudancas after update on public.orcamentos
  for each row execute function public.orcamento_log_mudancas();
