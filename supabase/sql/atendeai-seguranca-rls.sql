-- ============================================================
-- Atende.ai — Blindagem de segurança (RLS consolidado)
-- Rode no SQL Editor. Idempotente (pode rodar várias vezes).
-- ============================================================

-- 1. Reaplica o isolamento por empresa em TODAS as tabelas com empresa_id
--    (inclui as criadas depois: financeiro, documentos, frota, manutenções...)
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

-- 2. Empresas: usuário comum só enxerga e altera a própria empresa
alter table public.empresas enable row level security;
drop policy if exists isolamento_empresa on public.empresas;
create policy isolamento_empresa on public.empresas as restrictive for all to authenticated
  using (public.app_is_master() or id::text = public.app_usuario_empresa_id()::text)
  with check (public.app_is_master() or id::text = public.app_usuario_empresa_id()::text);

-- 3. Nenhuma tabela pública acessível a visitantes não logados (anon) diretamente.
--    Páginas públicas (/doc, /cotacao, /fiscal, /portal, webhook) usam funções SECURITY DEFINER.
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public'
           and tablename not in ('planos_base','modulos_adicionais','ajuda_artigos')
  loop
    execute format('revoke insert, update, delete on public.%I from anon', t);
  end loop;
end $$;

-- 4. Auditoria LGPD imutável: ninguém altera nem apaga logs
do $$ begin
  if exists (select 1 from pg_tables where schemaname='public' and tablename='auditoria_logs') then
    revoke update, delete, truncate on public.auditoria_logs from authenticated, anon;
  end if;
end $$;

-- 5. Toda função SECURITY DEFINER com search_path fixo (evita sequestro de esquema)
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
  loop
    execute format('alter function %s set search_path = public', f.sig);
  end loop;
end $$;

-- 6. Diagnóstico: tabelas públicas SEM RLS ativo (o resultado deve vir vazio)
select tablename as tabela_sem_rls from pg_tables
where schemaname = 'public' and not rowsecurity order by 1;
