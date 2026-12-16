-- Atende.ai — Visão consolidada da matriz + catálogo compartilhado com filiais
-- Rode inteiro no SQL Editor. Requer atendeai-isolamento-empresas.sql já aplicado.

-- 1) Switch na empresa matriz
alter table public.empresas add column if not exists compartilhar_catalogo_filiais boolean not null default false;

-- 2) Empresas que o usuário pode LER: a própria + filiais (matriz enxerga as filhas, só leitura)
create or replace function public.app_empresas_leitura()
returns uuid[] language sql stable security definer set search_path = public as $$
  select array(
    select e.id::uuid from public.empresas e
    where e.id::text = public.app_usuario_empresa_id()::text
       or e.empresa_pai_id::text = public.app_usuario_empresa_id()::text
  )
$$;

-- 3) Matriz que compartilha o catálogo com a empresa do usuário (ou nulo)
create or replace function public.app_empresa_catalogo_pai()
returns uuid language sql stable security definer set search_path = public as $$
  select p.id::uuid from public.empresas f join public.empresas p on p.id = f.empresa_pai_id
  where f.id::text = public.app_usuario_empresa_id()::text and p.compartilhar_catalogo_filiais
  limit 1
$$;

grant execute on function public.app_empresas_leitura() to authenticated;
grant execute on function public.app_empresa_catalogo_pai() to authenticated;

-- 4) Recria o isolamento: leitura ampliada (matriz → filiais; catálogo da matriz para filiais),
--    gravação continua estritamente na própria empresa.
do $$
declare t text; cat boolean;
begin
  for t in
    select c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'empresa_id' and tb.table_type = 'BASE TABLE'
      and c.table_name not in ('empresas','funcoes','perfil','menu','planos','modulos',
                               'planos_funcoes','modulos_funcoes','planos_base','modulos_adicionais')
  loop
    cat := t in ('itens','marcas','categorias','unidades','centro_custo');
    execute format('drop policy if exists isolamento_empresa on public.%I', t);
    execute format('drop policy if exists isolamento_empresa_sel on public.%I', t);
    execute format('drop policy if exists isolamento_empresa_ins on public.%I', t);
    execute format('drop policy if exists isolamento_empresa_upd on public.%I', t);
    execute format('drop policy if exists isolamento_empresa_del on public.%I', t);

    execute format($p$
      create policy isolamento_empresa_sel on public.%I as restrictive for select to authenticated
      using (public.app_is_master() or empresa_id is null
             or empresa_id::uuid = any(public.app_empresas_leitura())
             %s)
    $p$, t, case when cat then 'or empresa_id::uuid = public.app_empresa_catalogo_pai()' else '' end);

    execute format($p$
      create policy isolamento_empresa_ins on public.%I as restrictive for insert to authenticated
      with check (public.app_is_master() or empresa_id is null or empresa_id::text = public.app_usuario_empresa_id()::text)
    $p$, t);
    execute format($p$
      create policy isolamento_empresa_upd on public.%I as restrictive for update to authenticated
      using (public.app_is_master() or empresa_id is null or empresa_id::text = public.app_usuario_empresa_id()::text)
      with check (public.app_is_master() or empresa_id is null or empresa_id::text = public.app_usuario_empresa_id()::text)
    $p$, t);
    execute format($p$
      create policy isolamento_empresa_del on public.%I as restrictive for delete to authenticated
      using (public.app_is_master() or empresa_id is null or empresa_id::text = public.app_usuario_empresa_id()::text)
    $p$, t);
  end loop;
end $$;
