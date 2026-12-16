-- =====================================================================
-- Atende.ai — Auditoria LGPD + padronização de colunas de controle
-- Execute inteiro no SQL Editor. Pode rodar mais de uma vez (idempotente).
--
-- O que faz:
--  1. Padroniza TODAS as tabelas com id: created_at, updated_at,
--     criado_por, alterado_por (dados antigos de dt_criacao, criado_em,
--     dt_alteracao, atualizado_em são copiados; as colunas antigas
--     continuam existindo e sincronizadas, para nada quebrar).
--  2. Cria public.auditoria_logs (imutável: ninguém altera nem apaga).
--  3. Gatilho de carimbo (quem/quando) e gatilho de auditoria
--     (INSERT/UPDATE/DELETE com antes, depois e diff dos campos).
-- =====================================================================

-- ---------- 1. Tabela de auditoria ----------
create table if not exists public.auditoria_logs (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid,
  tabela text not null,
  registro_id text,
  operacao text not null check (operacao in ('INSERT','UPDATE','DELETE')),
  usuario_id uuid,
  usuario_nome text,
  usuario_email text,
  dados_anteriores jsonb,
  dados_novos jsonb,
  campos_alterados jsonb,
  ip text,
  user_agent text,
  criado_em timestamptz not null default now()
);

create index if not exists auditoria_logs_registro_idx on public.auditoria_logs (tabela, registro_id, criado_em desc);
create index if not exists auditoria_logs_empresa_idx on public.auditoria_logs (empresa_id, criado_em desc);
create index if not exists auditoria_logs_usuario_idx on public.auditoria_logs (usuario_id, criado_em desc);

-- Somente leitura pelo app. Inserção apenas pelo gatilho (security definer).
revoke all on public.auditoria_logs from public, anon, authenticated;
grant select on public.auditoria_logs to authenticated;
grant all on public.auditoria_logs to service_role;

alter table public.auditoria_logs enable row level security;

drop policy if exists auditoria_logs_leitura on public.auditoria_logs;
create policy auditoria_logs_leitura on public.auditoria_logs
  for select to authenticated
  using (
    public.app_is_master()
    or (
      empresa_id = public.app_usuario_empresa_id()
      and exists (
        select 1
        from public.usuarios u
        join public.menu m on m.perfil_id = u.perfil_id
        join public.funcoes f on f.id = m.funcoes_id
        where u.id = auth.uid()
          and f.path = '/auditoria'
          and coalesce(m.status, true) and coalesce(m.can_read, false)
      )
    )
  );

-- Imutabilidade reforçada: bloqueia UPDATE/DELETE até de quem tenha privilégio
create or replace function public.fn_auditoria_imutavel()
returns trigger language plpgsql as $$
begin
  raise exception 'Registros de auditoria são imutáveis (LGPD).';
end $$;

drop trigger if exists trg_auditoria_imutavel on public.auditoria_logs;
create trigger trg_auditoria_imutavel
  before update or delete on public.auditoria_logs
  for each row execute function public.fn_auditoria_imutavel();

-- ---------- 2. Gatilho de carimbo (quem / quando) ----------
create or replace function public.fn_carimbo_registro()
returns trigger language plpgsql as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_patch jsonb;
begin
  if tg_op = 'INSERT' then
    v_patch := jsonb_build_object(
      'created_at', coalesce((to_jsonb(new)->>'created_at')::timestamptz, v_now),
      'updated_at', v_now,
      'criado_por', coalesce((to_jsonb(new)->>'criado_por')::uuid, v_uid),
      'alterado_por', coalesce(v_uid, (to_jsonb(new)->>'alterado_por')::uuid),
      -- colunas legadas continuam preenchidas
      'dt_criacao', coalesce((to_jsonb(new)->>'dt_criacao')::timestamptz, v_now),
      'criado_em', coalesce((to_jsonb(new)->>'criado_em')::timestamptz, v_now),
      'dt_alteracao', v_now,
      'atualizado_em', v_now
    );
  else
    v_patch := jsonb_build_object(
      'created_at', (to_jsonb(old)->>'created_at')::timestamptz,  -- não pode ser alterado
      'criado_por', (to_jsonb(old)->>'criado_por')::uuid,
      'updated_at', v_now,
      'alterado_por', coalesce(v_uid, (to_jsonb(new)->>'alterado_por')::uuid),
      'dt_alteracao', v_now,
      'atualizado_em', v_now
    );
    if (to_jsonb(old) ? 'dt_criacao') then v_patch := v_patch || jsonb_build_object('dt_criacao', to_jsonb(old)->'dt_criacao'); end if;
    if (to_jsonb(old) ? 'criado_em')  then v_patch := v_patch || jsonb_build_object('criado_em',  to_jsonb(old)->'criado_em');  end if;
  end if;
  -- jsonb_populate_record ignora chaves que a tabela não tem
  new := jsonb_populate_record(new, jsonb_strip_nulls(v_patch));
  return new;
end $$;

-- ---------- 3. Gatilho de auditoria ----------
create or replace function public.fn_gravar_auditoria()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_diff jsonb := '{}'::jsonb;
  v_key text;
  v_uid uuid := auth.uid();
  v_nome text; v_email text;
  v_headers jsonb;
  v_ignorar text[] := array['updated_at','alterado_por','dt_alteracao','atualizado_em'];
begin
  if tg_op = 'UPDATE' then
    for v_key in select jsonb_object_keys(v_new) loop
      if v_key = any(v_ignorar) then continue; end if;
      if (v_old -> v_key) is distinct from (v_new -> v_key) then
        v_diff := v_diff || jsonb_build_object(v_key, jsonb_build_object('de', v_old -> v_key, 'para', v_new -> v_key));
      end if;
    end loop;
    if v_diff = '{}'::jsonb then return null; end if; -- nada relevante mudou
  end if;

  if v_uid is not null then
    select u.nome, u.email into v_nome, v_email from public.usuarios u where u.id = v_uid;
    if v_email is null then v_email := auth.jwt() ->> 'email'; end if;
  end if;

  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then v_headers := null;
  end;

  insert into public.auditoria_logs (
    empresa_id, tabela, registro_id, operacao, usuario_id, usuario_nome, usuario_email,
    dados_anteriores, dados_novos, campos_alterados, ip, user_agent
  ) values (
    case when tg_table_name = 'empresas' then (v_row->>'id')::uuid
         else nullif(v_row->>'empresa_id','')::uuid end,
    tg_table_name,
    coalesce(v_row->>'id', v_row::text),
    tg_op, v_uid, v_nome, v_email,
    v_old, v_new,
    case when tg_op = 'UPDATE' then v_diff end,
    split_part(coalesce(v_headers->>'x-forwarded-for', v_headers->>'cf-connecting-ip', ''), ',', 1),
    v_headers->>'user-agent'
  );
  return null;
exception when others then
  -- auditoria nunca deve impedir a operação do usuário
  raise warning 'auditoria falhou em %: %', tg_table_name, sqlerrm;
  return null;
end $$;

revoke all on function public.fn_gravar_auditoria() from public, anon, authenticated;

-- ---------- 4. Padroniza colunas e liga os gatilhos em todas as tabelas ----------
do $$
declare
  t text;
  -- tabelas fora da auditoria (logs técnicos / alto volume sem dado pessoal)
  sem_auditoria text[] := array[
    'auditoria_logs','projetos_eventos','fluxos_execucoes',
    'sistema_versoes','sistema_atualizacoes'
  ];
begin
  for t in
    select c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'id' and tb.table_type = 'BASE TABLE'
      and c.table_name <> 'auditoria_logs'
  loop
    execute format('alter table public.%I add column if not exists created_at timestamptz not null default now()', t);
    execute format('alter table public.%I add column if not exists updated_at timestamptz not null default now()', t);
    execute format('alter table public.%I add column if not exists criado_por uuid', t);
    execute format('alter table public.%I add column if not exists alterado_por uuid', t);

    -- herda datas das colunas legadas
    if exists (select 1 from information_schema.columns where table_schema='public' and table_name=t and column_name='dt_criacao') then
      execute format('update public.%I set created_at = dt_criacao where dt_criacao is not null and created_at > dt_criacao', t);
    end if;
    if exists (select 1 from information_schema.columns where table_schema='public' and table_name=t and column_name='criado_em') then
      execute format('update public.%I set created_at = criado_em where criado_em is not null and created_at > criado_em', t);
    end if;
    if exists (select 1 from information_schema.columns where table_schema='public' and table_name=t and column_name='dt_alteracao') then
      execute format('update public.%I set updated_at = dt_alteracao where dt_alteracao is not null', t);
    elsif exists (select 1 from information_schema.columns where table_schema='public' and table_name=t and column_name='atualizado_em') then
      execute format('update public.%I set updated_at = atualizado_em where atualizado_em is not null', t);
    else
      execute format('update public.%I set updated_at = created_at where updated_at > created_at', t);
    end if;

    execute format('create index if not exists %I on public.%I (created_at)', t || '_created_at_idx', t);

    execute format('drop trigger if exists trg_carimbo on public.%I', t);
    execute format('create trigger trg_carimbo before insert or update on public.%I for each row execute function public.fn_carimbo_registro()', t);

    execute format('drop trigger if exists trg_auditoria on public.%I', t);
    if not (t = any(sem_auditoria)) then
      execute format('create trigger trg_auditoria after insert or update or delete on public.%I for each row execute function public.fn_gravar_auditoria()', t);
    end if;
  end loop;
end $$;

-- Tabelas de vínculo sem coluna id (ex.: usuario_kanban) também são auditadas
drop trigger if exists trg_auditoria on public.usuario_kanban;
create trigger trg_auditoria after insert or update or delete on public.usuario_kanban
  for each row execute function public.fn_gravar_auditoria();

-- ---------- 5. Função de menu para a tela de Auditoria ----------
insert into public.funcoes (descricao, path, icone, menu_ativo, ordem, status)
select 'Auditoria (LGPD)', '/auditoria', 'ShieldCheck', true, 990, true
where not exists (select 1 from public.funcoes where path = '/auditoria');

-- Pronto. Depois de rodar, libere a função "Auditoria (LGPD)" aos perfis
-- desejados em Funções (por padrão só o Master enxerga).
