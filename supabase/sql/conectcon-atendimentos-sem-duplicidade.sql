-- ConectCon — Atendimentos sem chamado duplicado por contato
-- 1) fn_atendimento_aberto_contato: a tela consulta antes de abrir chamado manual.
-- 2) fn_atendimentos_duplicados_contato: lista outros chamados abertos do mesmo telefone (alerta no chat).
-- 3) Ajusta fluxo_webhook_receber SEM sobrescrever sua versão: trava por telefone (mensagens simultâneas)
--    e reaproveita chamado aberto do mesmo telefone na empresa, mesmo com cadastro de pessoa duplicado
--    ou outra instância.

create or replace function public.fn_atendimento_aberto_contato(
  p_empresa_id uuid default null, p_telefone text default null, p_pessoa_id uuid default null)
returns table(id uuid, protocolo text, departamento text, modo text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_master boolean := coalesce(public.app_is_master(), false);
  v_emp uuid; v_fone text := right(regexp_replace(coalesce(p_telefone,''),'\D','','g'), 10);
begin
  if auth.uid() is null then raise exception 'Sessão expirada'; end if;
  v_emp := case when v_master then coalesce(p_empresa_id, public.app_usuario_empresa_id()) else public.app_usuario_empresa_id() end;
  return query
  select a.id, a.protocolo::text, k.nome::text, a.modo_atendimento::text
    from public.atendimentos a
    left join public.kanban_nome k on k.id = a.kanban_nome_id
   where a.empresa_id = v_emp and a.encerrado_em is null
     and not exists (select 1 from public.kanban_etapas e where e.id = a.kanban_etapa_id and e.is_default_encerrado)
     and (a.pessoas_id = p_pessoa_id
          or (length(v_fone) >= 8 and a.pessoas_id in (
                select p.id from public.pessoas p where p.empresa_id = v_emp
                   and right(regexp_replace(coalesce(p.telefone,''),'\D','','g'), 10) = v_fone)))
   order by a.dt_ultimo_whatsapp desc nulls last, a.created_at desc
   limit 5;
end $$;
revoke all on function public.fn_atendimento_aberto_contato(uuid, text, uuid) from public, anon;
grant execute on function public.fn_atendimento_aberto_contato(uuid, text, uuid) to authenticated;

create or replace function public.fn_atendimentos_duplicados_contato(p_atendimento_id uuid)
returns table(id uuid, protocolo text, departamento text, modo text)
language plpgsql stable security definer set search_path = public as $$
declare v_at record; v_fone text;
begin
  if auth.uid() is null then raise exception 'Sessão expirada'; end if;
  select a.empresa_id, a.pessoas_id into v_at from public.atendimentos a where a.id = p_atendimento_id;
  if v_at.empresa_id is null then return; end if;
  if not coalesce(public.app_is_master(), false) and v_at.empresa_id <> public.app_usuario_empresa_id() then return; end if;
  select right(regexp_replace(coalesce(p.telefone,''),'\D','','g'), 10) into v_fone from public.pessoas p where p.id = v_at.pessoas_id;
  return query
  select a.id, a.protocolo::text, k.nome::text, a.modo_atendimento::text
    from public.atendimentos a
    left join public.kanban_nome k on k.id = a.kanban_nome_id
   where a.empresa_id = v_at.empresa_id and a.id <> p_atendimento_id and a.encerrado_em is null
     and not exists (select 1 from public.kanban_etapas e where e.id = a.kanban_etapa_id and e.is_default_encerrado)
     and (a.pessoas_id = v_at.pessoas_id
          or (length(coalesce(v_fone,'')) >= 8 and a.pessoas_id in (
                select p.id from public.pessoas p where p.empresa_id = v_at.empresa_id
                   and right(regexp_replace(coalesce(p.telefone,''),'\D','','g'), 10) = v_fone)))
   order by a.created_at desc limit 5;
end $$;
revoke all on function public.fn_atendimentos_duplicados_contato(uuid) from public, anon;
grant execute on function public.fn_atendimentos_duplicados_contato(uuid) to authenticated;

create index if not exists idx_atendimentos_pessoa_abertos
  on public.atendimentos (empresa_id, pessoas_id) where encerrado_em is null;

-- 3) Recebimento do WhatsApp
do $$
declare fonte text; novo text;
  antigo_busca constant text := 'WHERE a.pessoas_id = v_pessoa AND a.instancia_id = v_inst.id';
  nova_busca constant text := 'WHERE a.empresa_id = v_inst.empresa_id AND a.encerrado_em IS NULL AND (a.pessoas_id = v_pessoa OR a.pessoas_id IN (SELECT p2.id FROM public.pessoas p2 WHERE p2.empresa_id = v_inst.empresa_id AND right(regexp_replace(coalesce(p2.telefone,''''),''\D'','''',''g''), 10) = right(v_fone, 10)))';
  antigo_fone constant text := 'IF length(v_fone) < 8 THEN RAISE EXCEPTION ''Telefone inválido''; END IF;';
  trava constant text := ' PERFORM pg_advisory_xact_lock(hashtextextended(''atend:'' || right(v_fone, 10), 0));';
begin
  select pg_get_functiondef('public.fluxo_webhook_receber(text,text,text,text,text,text,text)'::regprocedure) into fonte;
  if position('pg_advisory_xact_lock' in fonte) > 0 then
    raise notice 'fluxo_webhook_receber já protegido contra duplicidade.'; return;
  end if;
  if position(antigo_busca in fonte) = 0 or position(antigo_fone in fonte) = 0 then
    raise exception 'Versão do recebimento diferente: envie a definição de fluxo_webhook_receber para adaptar sem sobrescrever suas configurações';
  end if;
  novo := replace(fonte, antigo_busca, nova_busca);
  novo := replace(novo, antigo_fone, antigo_fone || trava);
  execute novo;
end $$;
