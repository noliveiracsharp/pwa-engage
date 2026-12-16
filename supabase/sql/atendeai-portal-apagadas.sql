-- Portal do Cliente: oculta mensagens apagadas para todos
alter table public.atendimentos_mensagem add column if not exists apagada_para_todos boolean not null default false;

create or replace function public.portal_mensagens(p_telefone text, p_atendimento uuid)
returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object(
    'id', m.id, 'mensagem', m.mensagem, 'remetente_tipo', m.remetente_tipo,
    'url_midia', m.url_midia, 'tipo_midia', m.tipo_midia, 'nome_arquivo', m.nome_arquivo,
    'created_at', to_jsonb(m)->>'created_at'
  ) order by m.id), '[]'::json)
  from atendimentos_mensagem m
  join atendimentos a on a.id = m.atendimento_id
  join pessoas p on p.id = a.pessoas_id
  where m.atendimento_id = p_atendimento
    and coalesce(m.msg_interna, false) = false
    and m.apagada_para_todos = false
    and length(public.portal_tel(p_telefone)) >= 10
    and public.portal_tel(p.telefone) = public.portal_tel(p_telefone)
$$;

grant execute on function public.portal_mensagens(text, uuid) to anon, authenticated;
notify pgrst, 'reload schema';
