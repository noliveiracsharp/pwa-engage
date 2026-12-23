-- ConectCon — Modelos de requisição HTTP dos Fluxos de Atendimento
-- Execute no SQL Editor (pode reaplicar). Depende de atendeai-fluxos-atendimento.sql.
-- Cada empresa guarda suas requisições prontas; o fluxo recebe uma CÓPIA do modelo,
-- então alterar ou excluir um modelo nunca muda fluxos que já estão rodando.
BEGIN;

create table if not exists public.fluxos_http_modelos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  nome text not null,
  dados jsonb not null default '{}'::jsonb,
  padrao boolean not null default false,
  criado_por uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Um nome por empresa (sem diferenciar maiúsculas) e no máximo um modelo padrão.
create unique index if not exists fluxos_http_modelos_nome_uidx on public.fluxos_http_modelos (empresa_id, (lower(btrim(nome))));
create unique index if not exists fluxos_http_modelos_padrao_uidx on public.fluxos_http_modelos (empresa_id) where padrao;

revoke all on public.fluxos_http_modelos from public, anon;
grant select, insert, update, delete on public.fluxos_http_modelos to authenticated;
grant all on public.fluxos_http_modelos to service_role;

alter table public.fluxos_http_modelos enable row level security;

-- Mesma regra dos fluxos: a própria empresa ou o Master.
drop policy if exists fluxos_http_modelos_empresa on public.fluxos_http_modelos;
create policy fluxos_http_modelos_empresa on public.fluxos_http_modelos for all to authenticated
  using (public.app_is_master() or empresa_id = public.app_usuario_empresa_id())
  with check (public.app_is_master() or empresa_id = public.app_usuario_empresa_id());

-- As funções rodam com a permissão de quem chama: a regra acima decide o acesso.
create or replace function public.fn_fluxos_http_modelos(p_empresa uuid)
returns table (id uuid, nome text, dados jsonb, padrao boolean, updated_at timestamptz)
language sql stable security invoker set search_path = public as $$
  select m.id, m.nome, m.dados, m.padrao, m.updated_at
    from public.fluxos_http_modelos m
   where m.empresa_id = p_empresa
   order by lower(m.nome);
$$;

-- Salva pelo nome: nome novo cria, nome existente atualiza. p_padrao nulo mantém o que estava.
create or replace function public.fn_fluxo_http_modelo_salvar(p_empresa uuid, p_nome text, p_dados jsonb, p_padrao boolean default null)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_id uuid;
  v_nome text := btrim(coalesce(p_nome, ''));
begin
  if p_empresa is null then raise exception 'Empresa não informada.'; end if;
  if v_nome = '' or length(v_nome) > 80 then raise exception 'Informe um nome de até 80 caracteres.'; end if;
  if p_dados is null or jsonb_typeof(p_dados) <> 'object' then raise exception 'Dados do modelo inválidos.'; end if;
  if length(p_dados::text) > 200000 then raise exception 'Modelo grande demais.'; end if;
  if p_padrao is true then
    update public.fluxos_http_modelos set padrao = false where empresa_id = p_empresa and padrao;
  end if;
  insert into public.fluxos_http_modelos as m (empresa_id, nome, dados, padrao)
  values (p_empresa, v_nome, p_dados, coalesce(p_padrao, false))
  on conflict (empresa_id, (lower(btrim(nome)))) do update
     set nome = excluded.nome, dados = excluded.dados,
         padrao = coalesce(p_padrao, m.padrao), updated_at = now()
  returning m.id into v_id;
  return v_id;
end $$;

-- Marca (ou desmarca) o modelo com que os novos blocos de requisição nascem.
create or replace function public.fn_fluxo_http_modelo_padrao(p_id uuid, p_padrao boolean)
returns void language plpgsql security invoker set search_path = public as $$
declare v_empresa uuid;
begin
  select empresa_id into v_empresa from public.fluxos_http_modelos where id = p_id;
  if v_empresa is null then raise exception 'Modelo não encontrado.'; end if;
  if p_padrao then
    update public.fluxos_http_modelos set padrao = false where empresa_id = v_empresa and padrao and id <> p_id;
  end if;
  update public.fluxos_http_modelos set padrao = coalesce(p_padrao, false), updated_at = now() where id = p_id;
end $$;

create or replace function public.fn_fluxo_http_modelo_excluir(p_id uuid)
returns void language plpgsql security invoker set search_path = public as $$
begin
  delete from public.fluxos_http_modelos where id = p_id;
  if not found then raise exception 'Modelo não encontrado.'; end if;
end $$;

revoke all on function public.fn_fluxos_http_modelos(uuid) from public, anon;
revoke all on function public.fn_fluxo_http_modelo_salvar(uuid, text, jsonb, boolean) from public, anon;
revoke all on function public.fn_fluxo_http_modelo_padrao(uuid, boolean) from public, anon;
revoke all on function public.fn_fluxo_http_modelo_excluir(uuid) from public, anon;
grant execute on function public.fn_fluxos_http_modelos(uuid) to authenticated, service_role;
grant execute on function public.fn_fluxo_http_modelo_salvar(uuid, text, jsonb, boolean) to authenticated, service_role;
grant execute on function public.fn_fluxo_http_modelo_padrao(uuid, boolean) to authenticated, service_role;
grant execute on function public.fn_fluxo_http_modelo_excluir(uuid) to authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
