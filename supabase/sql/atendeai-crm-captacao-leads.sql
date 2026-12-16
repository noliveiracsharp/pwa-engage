-- Atende.ai — CRM Fase 2b/3: captação de leads (site/anúncios) + roleta de vendedores
-- Requer: atendeai-crm-fase1.sql e atendeai-crm-timeline.sql

alter table public.empresas add column if not exists leads_chave text;
create unique index if not exists empresas_leads_chave_idx on public.empresas (leads_chave) where leads_chave is not null;
alter table public.usuarios add column if not exists recebe_leads boolean not null default true;

-- Gera (ou troca) a chave da empresa do usuário logado
create or replace function public.crm_gerar_chave_leads(p_empresa_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_chave text;
begin
  if not exists (
    select 1 from usuarios u
     where u.auth_user_id = auth.uid() and (u.empresa_id = p_empresa_id or u.empresa_id is null)
  ) then
    raise exception 'Sem permissão';
  end if;
  v_chave := encode(gen_random_bytes(24), 'hex');
  update empresas set leads_chave = v_chave where id = p_empresa_id;
  return v_chave;
end $$;
grant execute on function public.crm_gerar_chave_leads(uuid) to authenticated;

-- Recebe o lead: cria/acha o cliente, sorteia o vendedor (roleta) e abre a Oferta
create or replace function public.crm_receber_lead(
  p_chave text, p_nome text, p_email text, p_telefone text,
  p_origem text, p_mensagem text, p_empresa text
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid; v_parc uuid; v_vend uuid; v_orc uuid; v_tel text;
begin
  select id into v_emp from empresas where leads_chave = p_chave;
  if v_emp is null then raise exception 'chave invalida'; end if;

  v_tel := nullif(regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g'), '');

  select id into v_parc from parceiros
   where empresa_id = v_emp
     and ((p_email is not null and lower(email) = lower(p_email))
       or (v_tel is not null and regexp_replace(coalesce(telefone, ''), '\D', '', 'g') = v_tel))
   limit 1;

  if v_parc is null then
    insert into parceiros (empresa_id, razao_social, nome_fantasia, email, telefone, is_cliente)
    values (v_emp, coalesce(nullif(p_empresa, ''), p_nome), p_nome, p_email,
            case when v_tel is null then null else '+' || case when length(v_tel) <= 11 then '55' || v_tel else v_tel end end,
            true)
    returning id into v_parc;
  end if;

  -- Roleta: vendedor ativo que recebe leads e está há mais tempo sem receber
  select u.id into v_vend from usuarios u
   where u.empresa_id = v_emp and coalesce(u.recebe_leads, true)
     and coalesce((to_jsonb(u)->>'ativo')::boolean, true)
   order by (select max(o.created_at) from orcamentos o where o.usuario_id = u.id and o.origem_lead is not null) nulls first, u.id
   limit 1;

  insert into orcamentos (empresa_id, parceiro_id, usuario_id, situacao, descricao, origem_lead,
                          proxima_acao_tipo, proxima_acao_em, proxima_acao_obs)
  values (v_emp, v_parc, v_vend, 'Em andamento', left(coalesce(p_mensagem, ''), 500),
          coalesce(nullif(p_origem, ''), 'Site'), 'ligacao', now() + interval '1 hour',
          'Primeiro contato com o lead')
  returning id into v_orc;

  insert into orcamento_interacoes (orcamento_id, empresa_id, usuario_id, tipo, descricao)
  values (v_orc, v_emp, v_vend, 'sistema',
          'Lead recebido (' || coalesce(nullif(p_origem, ''), 'Site') || ')' ||
          coalesce(E'\n' || nullif(p_mensagem, ''), ''));

  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.crm_receber_lead(text, text, text, text, text, text, text) to anon, authenticated;
