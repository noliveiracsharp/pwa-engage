-- ConectCon — Perfis de custo para precificar serviços (por cargo ou equipe)
-- Execute no SQL Editor (pode reaplicar). Depende de conectcon-perfil-gestor.sql (app_ve_tudo).
-- Cada empresa guarda os parâmetros da hora técnica (salário, encargos, estrutura, comissão…)
-- para reutilizar no cadastro de serviços. Como há salário, só gestores e o Master leem e gravam.
BEGIN;

do $$ begin
  -- fn_meu_escopo só existe com conectcon-perfil-gestor.sql: sem ele app_ve_tudo() pode ser o
  -- substituto que libera todos, e os salários ficariam visíveis à empresa inteira.
  if to_regprocedure('public.app_ve_tudo()') is null or to_regprocedure('public.fn_meu_escopo()') is null
     or to_regprocedure('public.app_is_master()') is null or to_regprocedure('public.app_usuario_empresa_id()') is null then
    raise exception 'Execute antes conectcon-perfil-gestor.sql (perfil gestor: fn_meu_escopo e app_ve_tudo).';
  end if;
end $$;

create table if not exists public.precificacao_perfis (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  nome text not null,
  dados jsonb not null default '{}'::jsonb,
  criado_por uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Um nome por empresa (sem diferenciar maiúsculas).
create unique index if not exists precificacao_perfis_nome_uidx on public.precificacao_perfis (empresa_id, (lower(btrim(nome))));

revoke all on public.precificacao_perfis from public, anon;
grant select, insert, update, delete on public.precificacao_perfis to authenticated;
grant all on public.precificacao_perfis to service_role;

alter table public.precificacao_perfis enable row level security;

-- Master em qualquer empresa; gestor só na própria.
drop policy if exists precificacao_perfis_gestao on public.precificacao_perfis;
create policy precificacao_perfis_gestao on public.precificacao_perfis for all to authenticated
  using (public.app_is_master() or (empresa_id = public.app_usuario_empresa_id() and public.app_ve_tudo()))
  with check (public.app_is_master() or (empresa_id = public.app_usuario_empresa_id() and public.app_ve_tudo()));

-- As funções rodam com a permissão de quem chama: a regra acima decide o acesso.
create or replace function public.fn_precificacao_perfis(p_empresa uuid)
returns table (id uuid, nome text, dados jsonb, updated_at timestamptz)
language sql stable security invoker set search_path = public as $$
  select m.id, m.nome, m.dados, m.updated_at
    from public.precificacao_perfis m
   where m.empresa_id = p_empresa
   order by lower(m.nome);
$$;

-- Salva pelo nome: nome novo cria, nome existente atualiza.
create or replace function public.fn_precificacao_perfil_salvar(p_empresa uuid, p_nome text, p_dados jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_id uuid;
  v_nome text := btrim(coalesce(p_nome, ''));
begin
  if p_empresa is null then raise exception 'Empresa não informada.'; end if;
  if v_nome = '' or length(v_nome) > 80 then raise exception 'Informe um nome de até 80 caracteres.'; end if;
  if p_dados is null or jsonb_typeof(p_dados) <> 'object' then raise exception 'Dados do perfil inválidos.'; end if;
  if length(p_dados::text) > 4000 then raise exception 'Perfil grande demais.'; end if;
  insert into public.precificacao_perfis as m (empresa_id, nome, dados)
  values (p_empresa, v_nome, p_dados)
  on conflict (empresa_id, (lower(btrim(nome)))) do update
     set nome = excluded.nome, dados = excluded.dados, updated_at = now()
  returning m.id into v_id;
  return v_id;
end $$;

create or replace function public.fn_precificacao_perfil_excluir(p_id uuid)
returns void language plpgsql security invoker set search_path = public as $$
begin
  delete from public.precificacao_perfis where id = p_id;
  if not found then raise exception 'Perfil não encontrado ou sem permissão.'; end if;
end $$;

revoke all on function public.fn_precificacao_perfis(uuid) from public, anon;
revoke all on function public.fn_precificacao_perfil_salvar(uuid, text, jsonb) from public, anon;
revoke all on function public.fn_precificacao_perfil_excluir(uuid) from public, anon;
grant execute on function public.fn_precificacao_perfis(uuid) to authenticated, service_role;
grant execute on function public.fn_precificacao_perfil_salvar(uuid, text, jsonb) to authenticated, service_role;
grant execute on function public.fn_precificacao_perfil_excluir(uuid) to authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
