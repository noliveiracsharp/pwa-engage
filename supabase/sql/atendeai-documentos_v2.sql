-- =====================================================================
-- Atende.ai — Módulo de Documentos (modelos + documentos por cadastro)
-- Rode no SQL Editor. Pode ser executado mais de uma vez.
-- Os modelos padrão são instalados pela tela /documentos (botão
-- "Instalar modelos padrão"), já com a empresa de quem clicou.
-- =====================================================================

create table if not exists public.documento_modelos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  titulo text not null,
  categoria text,
  entidade_tipo text not null check (entidade_tipo in ('usuario','parceiro','empresa','veiculo')),
  conteudo text not null default '',
  validade_dias integer,
  status boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  criado_por uuid,
  alterado_por uuid
);
create unique index if not exists documento_modelos_titulo_unico on public.documento_modelos (empresa_id, lower(titulo));

create table if not exists public.documentos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  modelo_id uuid references public.documento_modelos(id) on delete set null,
  titulo text not null,
  entidade_tipo text not null check (entidade_tipo in ('usuario','parceiro','empresa','veiculo')),
  entidade_id text not null,
  entidade_nome text,
  conteudo text not null default '',
  status text not null default 'rascunho' check (status in ('rascunho','emitido','assinado','cancelado')),
  dt_emissao date not null default current_date,
  dt_assinatura date,
  dt_vencimento date,
  anexo_url text,
  observacoes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  criado_por uuid,
  alterado_por uuid
);
create index if not exists documentos_entidade_idx on public.documentos (empresa_id, entidade_tipo, entidade_id);
create index if not exists documentos_vencimento_idx on public.documentos (empresa_id, dt_vencimento);

grant select, insert, update, delete on public.documento_modelos to authenticated;
grant select, insert, update, delete on public.documentos to authenticated;
grant all on public.documento_modelos to service_role;
grant all on public.documentos to service_role;

alter table public.documento_modelos enable row level security;
alter table public.documentos enable row level security;

drop policy if exists documento_modelos_empresa on public.documento_modelos;
create policy documento_modelos_empresa on public.documento_modelos for all to authenticated
  using (empresa_id::text = public.app_usuario_empresa_id()::text)
  with check (empresa_id::text = public.app_usuario_empresa_id()::text);

drop policy if exists documentos_empresa on public.documentos;
create policy documentos_empresa on public.documentos for all to authenticated
  using (empresa_id::text = public.app_usuario_empresa_id()::text)
  with check (empresa_id::text = public.app_usuario_empresa_id()::text);

-- Carimbo e auditoria LGPD (se o script de auditoria já foi executado)
do $$
declare t text;
begin
  foreach t in array array['documento_modelos','documentos'] loop
    if exists (select 1 from pg_proc where proname = 'fn_carimbo_registro') then
      execute format('drop trigger if exists trg_carimbo on public.%I', t);
      execute format('create trigger trg_carimbo before insert or update on public.%I for each row execute function public.fn_carimbo_registro()', t);
    end if;
    if exists (select 1 from pg_proc where proname = 'fn_gravar_auditoria') then
      execute format('drop trigger if exists trg_auditoria on public.%I', t);
      execute format('create trigger trg_auditoria after insert or update or delete on public.%I for each row execute function public.fn_gravar_auditoria()', t);
    end if;
  end loop;
end $$;

-- Função de menu
insert into public.funcoes (descricao, path, icone, menu_ativo, ordem, status)
select 'Documentos', '/documentos', 'FileText', true, 600, true
where not exists (select 1 from public.funcoes where path = '/documentos');


-- =====================================================================
-- Assinatura eletrônica opcional (link público por token)
-- =====================================================================
alter table public.documentos add column if not exists exige_assinatura_digital boolean not null default false;
alter table public.documentos add column if not exists token_publico text;
alter table public.documentos add column if not exists assinado_nome text;
alter table public.documentos add column if not exists assinado_documento text;
alter table public.documentos add column if not exists assinado_ip text;
alter table public.documentos add column if not exists assinado_user_agent text;
alter table public.documentos add column if not exists assinado_hash text;
alter table public.documentos add column if not exists assinado_em timestamptz;
create unique index if not exists documentos_token_unico on public.documentos (token_publico) where token_publico is not null;

create or replace function public.obter_documento_publico(_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d public.documentos; e jsonb;
begin
  select * into d from public.documentos
   where token_publico = _token and exige_assinatura_digital and status <> 'cancelado';
  if not found then return jsonb_build_object('encontrado', false); end if;
  select to_jsonb(x) into e from (select * from public.empresas where id = d.empresa_id) x;
  return jsonb_build_object(
    'encontrado', true,
    'documento', jsonb_build_object(
      'titulo', d.titulo, 'conteudo', d.conteudo, 'status', d.status,
      'dt_emissao', d.dt_emissao, 'entidade_nome', d.entidade_nome,
      'assinado_nome', d.assinado_nome, 'assinado_documento', d.assinado_documento,
      'assinado_ip', d.assinado_ip, 'assinado_hash', d.assinado_hash, 'assinado_em', d.assinado_em),
    'empresa', jsonb_build_object(
      'nome', coalesce(e->>'razao_social', e->>'nome', e->>'descricao'),
      'cnpj', coalesce(e->>'cnpj', e->>'documento')));
end $$;

create or replace function public.assinar_documento_publico(
  _token text, _nome text, _documento text, _ip text, _user_agent text, _hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d public.documentos;
begin
  select * into d from public.documentos where token_publico = _token and exige_assinatura_digital for update;
  if not found then return jsonb_build_object('sucesso', false, 'mensagem', 'Documento não encontrado.'); end if;
  if d.status = 'cancelado' then return jsonb_build_object('sucesso', false, 'mensagem', 'Documento cancelado.'); end if;
  if d.assinado_em is not null then return jsonb_build_object('sucesso', false, 'mensagem', 'Documento já assinado.'); end if;
  if length(trim(coalesce(_nome,''))) < 5 or length(regexp_replace(coalesce(_documento,''), '\D', '', 'g')) not in (11, 14) then
    return jsonb_build_object('sucesso', false, 'mensagem', 'Informe nome completo e CPF/CNPJ válidos.');
  end if;
  update public.documentos set
    status = 'assinado', dt_assinatura = current_date, assinado_em = now(),
    assinado_nome = trim(_nome), assinado_documento = regexp_replace(_documento, '\D', '', 'g'),
    assinado_ip = left(_ip, 64), assinado_user_agent = left(_user_agent, 400), assinado_hash = left(_hash, 128)
  where id = d.id;
  return jsonb_build_object('sucesso', true);
end $$;

revoke all on function public.obter_documento_publico(text) from public;
revoke all on function public.assinar_documento_publico(text, text, text, text, text, text) from public;
grant execute on function public.obter_documento_publico(text) to anon, authenticated;
grant execute on function public.assinar_documento_publico(text, text, text, text, text, text) to anon, authenticated;

-- Pronto. Em Funções, libere "Documentos" para os perfis desejados.
