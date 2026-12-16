-- AtendeAI · Condomínios · Solicitações de compra do estoque + responsável pelos avisos
-- Rode DEPOIS de atendeai-condominios-estoque.sql
create table if not exists public.cond_estoque_config (
  condominio_id uuid primary key,
  responsavel_nome text,
  responsavel_celular text,
  avisar_diretoria boolean not null default true,
  updated_at timestamptz not null default now()
);
create table if not exists public.cond_estoque_solicitacoes (
  id uuid primary key default gen_random_uuid(),
  condominio_id uuid not null,
  item_id uuid not null references public.cond_estoque_itens(id) on delete cascade,
  os_id uuid references public.manutencao_os(id) on delete set null,
  quantidade numeric not null check (quantidade > 0),
  observacao text,
  status text not null default 'pendente' check (status in ('pendente','comprada','cancelada')),
  solicitante text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  resolvida_em timestamptz
);
create index if not exists cond_estoque_solic_cond_idx on public.cond_estoque_solicitacoes(condominio_id, status);
alter table public.cond_estoque_config enable row level security;
alter table public.cond_estoque_solicitacoes enable row level security;
do $$ declare t text; begin
  foreach t in array array['cond_estoque_config','cond_estoque_solicitacoes'] loop
    execute format('drop policy if exists %1$s_acesso on public.%1$s', t);
    execute format('create policy %1$s_acesso on public.%1$s for all to authenticated using (app_is_master() or condominio_id in (select cond_empresas_visiveis())) with check (app_is_master() or condominio_id in (select cond_empresas_visiveis()))', t);
  end loop; end $$;
grant select, insert, update, delete on public.cond_estoque_config, public.cond_estoque_solicitacoes to authenticated;
