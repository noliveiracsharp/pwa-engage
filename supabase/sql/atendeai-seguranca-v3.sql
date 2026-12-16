-- ============================================================
-- Atende.ai — Blindagem v2: arquivos privados + permissões de perfil no banco
-- Rode no SQL Editor. Idempotente (pode rodar várias vezes).
-- Requer: atendeai-isolamento-empresas.sql (app_is_master / app_usuario_empresa_id)
-- ============================================================

-- PARTE 0 — Funções de contexto (sem depender da coluna auth_user_id)
create or replace function public.app_usuario_empresa_id()
returns uuid language sql stable security definer set search_path = public as $$
  select u.empresa_id::uuid from public.usuarios u
  where (u.id::text = auth.uid()::text
         or coalesce(to_jsonb(u)->>'auth_user_id', '') = auth.uid()::text
         or lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')))
  limit 1
$$;
create or replace function public.app_is_master()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.usuarios u join public.perfil p on p.id = u.perfil_id
    where (u.id::text = auth.uid()::text
           or coalesce(to_jsonb(u)->>'auth_user_id', '') = auth.uid()::text
           or lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')))
      and (p.ordem = 0 or p.descricao ilike '%master%')
  )
$$;
grant execute on function public.app_usuario_empresa_id() to authenticated;
grant execute on function public.app_is_master() to authenticated;

-- ------------------------------------------------------------
-- PARTE 1 — Bucket PRIVADO para comprovantes de reembolso e documentos assinados
-- Caminho dos arquivos: <empresa_id>/<pasta>/<arquivo>
-- ------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('privado', 'privado', false, 20971520)
on conflict (id) do update set public = false;

drop policy if exists privado_ler on storage.objects;
drop policy if exists privado_enviar on storage.objects;
drop policy if exists privado_alterar on storage.objects;
drop policy if exists privado_apagar on storage.objects;

create policy privado_ler on storage.objects for select to authenticated
  using (bucket_id = 'privado' and (public.app_is_master()
         or (storage.foldername(name))[1] = public.app_usuario_empresa_id()::text));
create policy privado_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'privado' and (public.app_is_master()
         or (storage.foldername(name))[1] = public.app_usuario_empresa_id()::text));
create policy privado_alterar on storage.objects for update to authenticated
  using (bucket_id = 'privado' and (public.app_is_master()
         or (storage.foldername(name))[1] = public.app_usuario_empresa_id()::text));
create policy privado_apagar on storage.objects for delete to authenticated
  using (bucket_id = 'privado' and (public.app_is_master()
         or (storage.foldername(name))[1] = public.app_usuario_empresa_id()::text));

-- ------------------------------------------------------------
-- PARTE 2 — Permissões do perfil (tabela menu) validadas no banco
-- Cada tabela protegida é ligada a uma ou mais telas (funcoes.path).
-- O usuário precisa ter can_create / can_update / can_delete em pelo menos
-- uma dessas telas. Master, automações do servidor e triggers internos passam.
-- ------------------------------------------------------------
create table if not exists public.seguranca_tabela_tela (
  tabela text not null,
  path   text not null,
  primary key (tabela, path)
);
grant select on public.seguranca_tabela_tela to authenticated;
grant all on public.seguranca_tabela_tela to service_role;
alter table public.seguranca_tabela_tela enable row level security;
drop policy if exists ler_mapa on public.seguranca_tabela_tela;
create policy ler_mapa on public.seguranca_tabela_tela for select to authenticated using (true);
revoke insert, update, delete on public.seguranca_tabela_tela from authenticated, anon;

insert into public.seguranca_tabela_tela (tabela, path) values
  ('menu', '/funcoes'), ('menu', '/perfil'),
  ('funcoes', '/funcoes'),
  ('perfil', '/perfil'), ('perfil', '/funcoes'),
  ('parceiros', '/parceiros'), ('parceiros', '/orcamentos'), ('parceiros', '/atendimentos'),
  ('itens', '/itens'),
  ('orcamentos', '/orcamentos'), ('orcamentos', '/kanban'), ('orcamentos', '/cotacoes'),
  ('orcamento_itens', '/orcamentos'), ('orcamento_itens', '/cotacoes'),
  ('financeiro_titulos', '/financeiro'), ('financeiro_titulos', '/orcamentos'),
  ('financeiro_titulos', '/reembolsos'), ('financeiro_titulos', '/kanban'),
  ('centro_custos', '/centro_custos'), ('centro_custos', '/financeiro'),
  ('empresas', '/empresas'),
  ('documentos', '/documentos'), ('documentos', '/usuarios'), ('documentos', '/parceiros'),
  ('documentos', '/empresas'), ('documentos', '/veiculos'),
  ('documento_modelos', '/documentos')
on conflict do nothing;

create or replace function public.app_pode(p_tabela text, p_operacao text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.usuarios u
    join public.menu m on m.perfil_id = u.perfil_id
    join public.funcoes f on f.id::text = coalesce(to_jsonb(m)->>'funcoes_id', to_jsonb(m)->>'funcao_id')
    join public.seguranca_tabela_tela s on s.path = f.path and s.tabela = p_tabela
    where (u.id::text = auth.uid()::text
           or coalesce(to_jsonb(u)->>'auth_user_id', '') = auth.uid()::text
           or lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')))
      and coalesce(m.status, true)
      and case p_operacao
            when 'INSERT' then coalesce(m.can_create, false)
            when 'UPDATE' then coalesce(m.can_update, false)
            when 'DELETE' then coalesce(m.can_delete, false)
            else false end
  )
$$;
grant execute on function public.app_pode(text, text) to authenticated;

create or replace function public.app_validar_permissao()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Automação do servidor (sem usuário), master, ou trigger disparado por outro trigger
  if auth.uid() is null or public.app_is_master() or pg_trigger_depth() > 1 then
    return coalesce(new, old);
  end if;
  if not public.app_pode(tg_table_name, tg_op) then
    raise exception 'Seu perfil não tem permissão para % em %', 
      case tg_op when 'INSERT' then 'incluir' when 'UPDATE' then 'alterar' else 'excluir' end,
      tg_table_name
      using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  for t in select distinct tabela from public.seguranca_tabela_tela loop
    if exists (select 1 from pg_tables where schemaname = 'public' and tablename = t) then
      execute format('drop trigger if exists zz_validar_permissao on public.%I', t);
      execute format('create trigger zz_validar_permissao before insert or update or delete on public.%I
                      for each row execute function public.app_validar_permissao()', t);
    end if;
  end loop;
end $$;

-- Para proteger outra tabela no futuro:
--   insert into public.seguranca_tabela_tela values ('nome_tabela', '/tela');
--   e rode novamente o bloco "do $$ ... $$" acima.
