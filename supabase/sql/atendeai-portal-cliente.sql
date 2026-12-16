-- Portal do Cliente: acesso só pelas funções abaixo (sem liberar as tabelas para visitantes).
-- Cada chamada exige o telefone; mensagens internas nunca são devolvidas.

create or replace function public.portal_tel(v text) returns text
language sql immutable as $$
  select case when length(d) >= 12 and left(d,2) = '55' then substr(d,3) else d end
  from (select regexp_replace(coalesce(v,''), '\D', '', 'g') as d) x
$$;

create or replace function public.portal_login(p_telefone text)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object('id', p.id, 'nome', p.nome)
  from pessoas p
  where length(public.portal_tel(p_telefone)) >= 10
    and public.portal_tel(p.telefone) = public.portal_tel(p_telefone)
  limit 1
$$;

create or replace function public.portal_chamados(p_telefone text)
returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object(
    'id', a.id, 'status', a.status, 'dt_ultimo_whatsapp', a.dt_ultimo_whatsapp,
    'etapa', e.descricao, 'created_at', a.created_at
  ) order by a.dt_ultimo_whatsapp desc nulls last), '[]'::json)
  from atendimentos a
  join pessoas p on p.id = a.pessoas_id
  left join kanban_etapas e on e.id = a.kanban_etapa_id
  where length(public.portal_tel(p_telefone)) >= 10
    and public.portal_tel(p.telefone) = public.portal_tel(p_telefone)
$$;

create or replace function public.portal_mensagens(p_telefone text, p_atendimento uuid)
returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object(
    'id', m.id, 'mensagem', m.mensagem, 'remetente_tipo', m.remetente_tipo,
    'url_midia', m.url_midia, 'tipo_midia', m.tipo_midia, 'nome_arquivo', m.nome_arquivo,
    'created_at', m.created_at
  ) order by m.created_at), '[]'::json)
  from atendimentos_mensagem m
  join atendimentos a on a.id = m.atendimento_id
  join pessoas p on p.id = a.pessoas_id
  where m.atendimento_id = p_atendimento
    and coalesce(m.msg_interna, false) = false
    and length(public.portal_tel(p_telefone)) >= 10
    and public.portal_tel(p.telefone) = public.portal_tel(p_telefone)
$$;

grant execute on function public.portal_login(text), public.portal_chamados(text),
  public.portal_mensagens(text, uuid) to anon, authenticated;

notify pgrst, 'reload schema';
