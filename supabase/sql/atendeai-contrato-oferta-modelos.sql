-- Textos do contrato da Oferta personalizados por empresa (Documentos → Contrato da Oferta)
-- Seções: 'geral' (condições gerais) e 'A','B','C','D' (anexos). Sem linha = texto padrão do sistema.
create table if not exists public.contratos_modelos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null,
  secao text not null check (secao in ('geral','A','B','C','D')),
  conteudo text not null,
  updated_at timestamptz not null default now(),
  unique (empresa_id, secao)
);

alter table public.contratos_modelos enable row level security;
grant select, insert, update, delete on public.contratos_modelos to authenticated;

drop policy if exists contratos_modelos_rw on public.contratos_modelos;
create policy contratos_modelos_rw on public.contratos_modelos for all to authenticated
  using (public.app_is_master() or empresa_id::text = public.app_usuario_empresa_id()::text)
  with check (public.app_is_master() or empresa_id::text = public.app_usuario_empresa_id()::text);
grant all on public.contratos_modelos to service_role;

-- Link público da minuta: devolve só os textos da empresa dona da oferta do token.
create or replace function public.obter_contrato_modelos_publico(_token text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_object_agg(m.secao, m.conteudo), '{}'::jsonb)
  from public.orcamentos o
  join public.contratos_modelos m on m.empresa_id = o.empresa_id
  where o.token_publico::text = _token;
$$;
grant execute on function public.obter_contrato_modelos_publico(text) to anon, authenticated;
