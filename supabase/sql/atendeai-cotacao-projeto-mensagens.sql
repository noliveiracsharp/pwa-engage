-- Atende.ai — Projeto na cotação + textos configuráveis do WhatsApp
alter table public.cotacoes add column if not exists projeto_nome text;

create table if not exists public.mensagens_modelos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  chave text not null,
  texto text not null,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (empresa_id, chave)
);

alter table public.mensagens_modelos enable row level security;
grant select, insert, update, delete on public.mensagens_modelos to authenticated;

drop policy if exists mensagens_modelos_empresa on public.mensagens_modelos;
create policy mensagens_modelos_empresa on public.mensagens_modelos
  for all to authenticated
  using (empresa_id = public.cobranca_minha_empresa())
  with check (empresa_id = public.cobranca_minha_empresa());
