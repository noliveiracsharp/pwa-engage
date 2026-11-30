-- Desempenho: leituras de apoio (plano de contas, parceiros, centros de custo...) e selo do menu Atendimentos.
-- Idempotente: pode rodar de novo. Não muda permissões nem dados.
--
-- 1) As procedures fn_lista_<tabela> foram criadas com "set search_path". Com essa opção o Postgres NÃO
--    consegue "abrir" a função dentro da consulta: lê a tabela INTEIRA (aplicando RLS linha a linha)
--    e só depois filtra por empresa. Era isso que levava 5–8 s e estourava o tempo limite.
--    Sem a opção, o filtro por empresa entra direto na consulta e usa índice. O corpo já usa
--    "public." explícito, então continua seguro. Permissões (grants) e RLS ficam como estão.
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as fn
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'fn\_lista\_%' and p.pronargs = 0
       and p.prolang = (select oid from pg_language where lanname = 'sql')
       and not p.prosecdef and p.proconfig is not null
       and p.prosrc ~* '^\s*table\s+public\.'
  loop
    execute format('alter function %s reset all', r.fn);
  end loop;
end $$;

-- 2) Selo do menu Atendimentos: antes baixava a tabela atendimentos inteira em TODA tela.
--    Agora conta no banco só os chamados abertos da empresa (aguardando atendente ou com não lidas).
create index if not exists idx_atendimentos_empresa_abertos
  on public.atendimentos (empresa_id) where encerrado_em is null;

create or replace function public.fn_atendimentos_selo(p_empresa_id uuid default null)
returns integer language plpgsql stable security definer set search_path = public as $$
declare
  v_master boolean := coalesce(public.app_is_master(), false);
  v_emp uuid;
  v_qtd integer;
begin
  if auth.uid() is null then return 0; end if;
  v_emp := case when v_master then p_empresa_id else public.app_usuario_empresa_id() end;
  if v_emp is null and not v_master then return 0; end if;
  select count(*) into v_qtd
  from (
    select to_jsonb(a) as j from public.atendimentos a
     where a.encerrado_em is null and (v_emp is null or a.empresa_id = v_emp)
  ) t
  where (
      nullif(coalesce(t.j->>'usuario_responsavel_id', t.j->>'responsavel_id'), '') is null
      and upper(coalesce(t.j->>'modo', t.j->>'modo_atendimento', t.j->>'atendido_por', '')) <> 'IA'
      and coalesce(t.j->>'status_atendimento', t.j->>'situacao', t.j->>'status', '') !~* 'encerr|finaliz|conclu|fechad'
    )
    or coalesce(nullif(coalesce(t.j->>'nao_lidas', t.j->>'qtd_nao_lidas', t.j->>'mensagens_nao_lidas'), ''), '0')::numeric > 0;
  return coalesce(v_qtd, 0);
end $$;
revoke all on function public.fn_atendimentos_selo(uuid) from public, anon;
grant execute on function public.fn_atendimentos_selo(uuid) to authenticated;

-- 3) Índices das leituras globais que estouravam o tempo.
create index if not exists idx_chat_canais_empresa_tipo on public.chat_interno_canais (empresa_id, tipo);
create index if not exists idx_projetos_eventos_usuario_data on public.projetos_eventos (usuario_id, created_at desc);
do $$ begin
  if to_regclass('public.plano_contas') is not null then
    execute 'create index if not exists idx_plano_contas_empresa on public.plano_contas (empresa_id)'; end if;
  if to_regclass('public.centro_custo') is not null then
    execute 'create index if not exists idx_centro_custo_empresa on public.centro_custo (empresa_id)'; end if;
  if to_regclass('public.parceiros') is not null then
    execute 'create index if not exists idx_parceiros_empresa on public.parceiros (empresa_id)'; end if;
end $$;

analyze public.atendimentos;
notify pgrst, 'reload schema';
