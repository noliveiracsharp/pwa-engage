-- Atende.ai — Isolamento por empresa no banco (RLS restritiva)
-- Master (perfil ordem 0) vê tudo; demais usuários só linhas com empresa_id = sua empresa
-- (linhas com empresa_id nulo continuam visíveis, ex.: modelos globais).
-- As políticas são RESTRICTIVE: somam-se às existentes como um "E", sem afrouxar nada.

create or replace function public.app_usuario_empresa_id()
returns uuid language sql stable security definer set search_path = public as $$
  select u.empresa_id::uuid from public.usuarios u
  where u.auth_user_id = auth.uid() or u.id::text = auth.uid()::text
     or lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  order by (u.auth_user_id = auth.uid()) desc nulls last
  limit 1
$$;

create or replace function public.app_is_master()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.usuarios u join public.perfil p on p.id = u.perfil_id
    where (u.auth_user_id = auth.uid() or u.id::text = auth.uid()::text
           or lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')))
      and (p.ordem = 0 or p.descricao ilike '%master%')
  )
$$;

grant execute on function public.app_usuario_empresa_id() to authenticated;
grant execute on function public.app_is_master() to authenticated;

do $$
declare t text;
begin
  for t in
    select c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'empresa_id' and tb.table_type = 'BASE TABLE'
      and c.table_name not in ('empresas','funcoes','perfil','menu','planos','modulos',
                               'planos_funcoes','modulos_funcoes','planos_base','modulos_adicionais')
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists isolamento_empresa on public.%I', t);
    execute format($p$
      create policy isolamento_empresa on public.%I as restrictive for all to authenticated
      using (public.app_is_master() or empresa_id is null or empresa_id::text = public.app_usuario_empresa_id()::text)
      with check (public.app_is_master() or empresa_id is null or empresa_id::text = public.app_usuario_empresa_id()::text)
    $p$, t);
  end loop;
end $$;

-- Se uma tabela ainda não tinha nenhuma política, crie uma permissiva básica para usuários logados:
-- create policy acesso_logado on public.<tabela> for all to authenticated using (true) with check (true);
