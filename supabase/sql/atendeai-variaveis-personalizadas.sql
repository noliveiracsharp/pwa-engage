-- Variáveis personalizadas por empresa ({{chave_pix}}, {{horario_funcionamento}}...)
create table if not exists public.variaveis_personalizadas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null,
  chave text not null check (chave ~ '^[a-z0-9_]+$'),
  valor text not null default '',
  criado_em timestamptz not null default now(),
  unique (empresa_id, chave)
);
alter table public.variaveis_personalizadas enable row level security;
grant select, insert, update, delete on public.variaveis_personalizadas to authenticated;
drop policy if exists variaveis_empresa on public.variaveis_personalizadas;
create policy variaveis_empresa on public.variaveis_personalizadas for all to authenticated
  using (empresa_id = public.cobranca_minha_empresa())
  with check (empresa_id = public.cobranca_minha_empresa());
