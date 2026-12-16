-- Atende.ai — DDA (boletos emitidos contra o CNPJ da empresa)
-- Rode no SQL Editor do seu Supabase. Idempotente.

create table if not exists public.financeiro_dda (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  codigo_barras text not null,
  linha_digitavel text,
  cedente_documento text,
  cedente_nome text,
  vencimento date,
  valor numeric(14,2) not null default 0,
  status text not null default 'pendente' check (status in ('pendente','conciliado','ignorado')),
  titulo_id uuid references public.financeiro_titulos(id) on delete set null,
  arquivo text,
  created_at timestamptz not null default now(),
  unique (empresa_id, codigo_barras)
);

grant select, insert, update, delete on public.financeiro_dda to authenticated;
grant all on public.financeiro_dda to service_role;

alter table public.financeiro_dda enable row level security;

-- Mesma regra de isolamento usada em financeiro_titulos: só a empresa do usuário (Master vê todas).
drop policy if exists financeiro_dda_empresa on public.financeiro_dda;
create policy financeiro_dda_empresa on public.financeiro_dda
  for all to authenticated
  using (
    empresa_id in (select u.empresa_id from public.usuarios u where u.id = auth.uid())
    or exists (select 1 from public.usuarios u join public.perfil p on p.id = u.perfil_id
               where u.id = auth.uid() and p.ordem = 0)
  )
  with check (
    empresa_id in (select u.empresa_id from public.usuarios u where u.id = auth.uid())
    or exists (select 1 from public.usuarios u join public.perfil p on p.id = u.perfil_id
               where u.id = auth.uid() and p.ordem = 0)
  );

create index if not exists financeiro_dda_empresa_status on public.financeiro_dda (empresa_id, status, vencimento);
