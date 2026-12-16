-- Atende.ai — Link público de agendamento (estilo Calendly) no Planner
create table if not exists public.planner_agendamento (
  usuario_id uuid primary key,
  empresa_id uuid not null,
  slug text not null unique,
  ativo boolean not null default false,
  titulo text not null default 'Reunião',
  descricao text not null default '',
  duracao_min int not null default 30 check (duracao_min between 5 and 480),
  intervalo_min int not null default 0 check (intervalo_min between 0 and 240),
  antecedencia_h int not null default 2 check (antecedencia_h between 0 and 720),
  horizonte_dias int not null default 30 check (horizonte_dias between 1 and 365),
  modalidade text not null default 'online' check (modalidade in ('online','presencial')),
  local text not null default '',
  janelas jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.planner_agendamento enable row level security;
grant select, insert, update, delete on public.planner_agendamento to authenticated;
drop policy if exists pa_dono on public.planner_agendamento;
create policy pa_dono on public.planner_agendamento for all to authenticated
  using (usuario_id = auth.uid()) with check (usuario_id = auth.uid());

-- Página pública: perfil, configuração e horários ocupados (sem expor títulos).
create or replace function public.agenda_publica(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c public.planner_agendamento; u jsonb; e jsonb;
begin
  select * into c from public.planner_agendamento where slug = lower(p_slug) and ativo;
  if not found then return jsonb_build_object('encontrado', false); end if;
  select to_jsonb(x) into u from public.usuarios x where x.id = c.usuario_id;
  select to_jsonb(x) into e from public.empresas x where x.id = c.empresa_id;
  return jsonb_build_object(
    'encontrado', true,
    'nome', coalesce(u->>'nome', ''),
    'foto', coalesce(u->>'foto', u->>'avatar_url', ''),
    'cargo', coalesce(u->>'cargo', u->>'funcao', ''),
    'empresa', coalesce(e->>'nome_fantasia', e->>'nome', e->>'razao_social', ''),
    'logo', coalesce(e->>'logo_claro', e->>'logo', e->>'logo_url', ''),
    'config', jsonb_build_object('titulo', c.titulo, 'descricao', c.descricao, 'duracao_min', c.duracao_min,
      'intervalo_min', c.intervalo_min, 'antecedencia_h', c.antecedencia_h, 'horizonte_dias', c.horizonte_dias,
      'modalidade', c.modalidade, 'local', c.local, 'janelas', c.janelas, 'slug', c.slug, 'ativo', c.ativo),
    'ocupados', coalesce((
      select jsonb_agg(jsonb_build_object('inicio', i, 'fim', f)) from (
        select r.inicio i, r.inicio + make_interval(mins => r.duracao_min) f from public.reunioes r
          where not r.cancelada and (r.criado_por = c.usuario_id or c.usuario_id = any(r.participantes))
            and r.inicio between now() - interval '1 day' and now() + make_interval(days => c.horizonte_dias + 1)
        union all
        select b.inicio, b.fim from public.planner_bloqueios b
          where b.usuario_id = c.usuario_id and b.fim > now() and b.inicio < now() + make_interval(days => c.horizonte_dias + 1)
      ) t), '[]'::jsonb)
  );
end $$;

-- Confirma o agendamento revalidando janela, antecedência e conflitos.
create or replace function public.agendar_publico(p_slug text, p_inicio timestamptz, p_nome text, p_email text, p_telefone text, p_assunto text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare c public.planner_agendamento; v_fim timestamptz; v_local timestamp; v_hm int; v_ok boolean := false; j jsonb; v_sala text; v_id uuid;
begin
  select * into c from public.planner_agendamento where slug = lower(p_slug) and ativo for update;
  if not found then raise exception 'Agenda indisponível.'; end if;
  if coalesce(trim(p_nome), '') = '' or coalesce(trim(p_email), '') = '' then raise exception 'Informe nome e e-mail.'; end if;
  if p_inicio < now() + make_interval(hours => c.antecedencia_h) or p_inicio > now() + make_interval(days => c.horizonte_dias) then
    raise exception 'Horário fora do período permitido.'; end if;
  v_fim := p_inicio + make_interval(mins => c.duracao_min);
  v_local := p_inicio at time zone 'America/Sao_Paulo';
  v_hm := extract(hour from v_local)::int * 60 + extract(minute from v_local)::int;
  for j in select * from jsonb_array_elements(coalesce(c.janelas -> extract(dow from v_local)::int::text, '[]'::jsonb)) loop
    if v_hm >= split_part(j->>'inicio', ':', 1)::int * 60 + split_part(j->>'inicio', ':', 2)::int
       and v_hm + c.duracao_min <= split_part(j->>'fim', ':', 1)::int * 60 + split_part(j->>'fim', ':', 2)::int then v_ok := true; end if;
  end loop;
  if not v_ok then raise exception 'Horário fora da disponibilidade.'; end if;
  if exists (select 1 from public.reunioes r where not r.cancelada and (r.criado_por = c.usuario_id or c.usuario_id = any(r.participantes))
      and r.inicio < v_fim and r.inicio + make_interval(mins => r.duracao_min) > p_inicio)
     or exists (select 1 from public.planner_bloqueios b where b.usuario_id = c.usuario_id and b.inicio < v_fim and b.fim > p_inicio) then
    raise exception 'Esse horário acabou de ser ocupado. Escolha outro.'; end if;
  v_sala := 'atendeai-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);
  insert into public.reunioes (empresa_id, criado_por, titulo, pauta, inicio, duracao_min, sala, video, participantes, convidados, modalidade, local)
  values (c.empresa_id, c.usuario_id, c.titulo || ' — ' || left(trim(p_nome), 80), left(coalesce(p_assunto, ''), 2000), p_inicio, c.duracao_min, v_sala, true, '{}',
    jsonb_build_array(jsonb_build_object('nome', left(trim(p_nome), 120), 'email', left(trim(p_email), 200), 'telefone', left(coalesce(p_telefone, ''), 30))),
    c.modalidade, nullif(c.local, ''))
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'sala', v_sala, 'modalidade', c.modalidade, 'local', c.local);
end $$;

revoke all on function public.agenda_publica(text) from public;
revoke all on function public.agendar_publico(text, timestamptz, text, text, text, text) from public;
grant execute on function public.agenda_publica(text) to anon, authenticated;
grant execute on function public.agendar_publico(text, timestamptz, text, text, text, text) to anon, authenticated;
notify pgrst, 'reload schema';
