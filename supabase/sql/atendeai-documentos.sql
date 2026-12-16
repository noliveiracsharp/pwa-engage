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

-- Pronto. Em Funções, libere "Documentos" para os perfis desejados.
