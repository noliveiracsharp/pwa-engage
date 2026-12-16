-- Planner: horário de trabalho e bloqueios de agenda
create table if not exists public.planner_expediente (
  usuario_id uuid primary key,
  empresa_id uuid,
  dias int[] not null default '{1,2,3,4,5}',
  inicio text not null default '08:00',
  fim text not null default '18:00',
  updated_at timestamptz not null default now()
);
create table if not exists public.planner_bloqueios (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid,
  usuario_id uuid not null,
  inicio timestamptz not null,
  fim timestamptz not null,
  titulo text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists planner_bloqueios_usuario_idx on public.planner_bloqueios(usuario_id, inicio);
alter table public.planner_expediente enable row level security;
alter table public.planner_bloqueios enable row level security;
grant select, insert, update, delete on public.planner_expediente, public.planner_bloqueios to authenticated;
-- Toda a equipe vê (para enxergar disponibilidade); só o dono altera.
drop policy if exists pe_ler on public.planner_expediente;
create policy pe_ler on public.planner_expediente for select to authenticated using (true);
drop policy if exists pe_dono on public.planner_expediente;
create policy pe_dono on public.planner_expediente for all to authenticated using (usuario_id = auth.uid()) with check (usuario_id = auth.uid());
drop policy if exists pb_ler on public.planner_bloqueios;
create policy pb_ler on public.planner_bloqueios for select to authenticated using (true);
drop policy if exists pb_dono on public.planner_bloqueios;
create policy pb_dono on public.planner_bloqueios for all to authenticated using (usuario_id = auth.uid()) with check (usuario_id = auth.uid());
notify pgrst, 'reload schema';
