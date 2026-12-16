-- Atende.ai — Classificação de Parceiros (recursiva), geolocalização e tipo de pessoa em Empresas
-- Rode no SQL Editor do seu Supabase.

-- 1) Tabela de classificações (árvore pai/filho por empresa)
create table if not exists public.parceiros_classifica (
  id uuid primary key default gen_random_uuid(),
  classifica_pai_id uuid references public.parceiros_classifica(id) on delete set null,
  empresa_id uuid references public.empresas(id) on delete cascade,
  descricao text not null,
  status boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  dt_criacao timestamptz not null default now(),
  criado_por uuid,
  alterado_por uuid,
  constraint parceiros_classifica_sem_auto_pai check (classifica_pai_id is null or classifica_pai_id <> id)
);
create unique index if not exists parceiros_classifica_unica
  on public.parceiros_classifica (empresa_id, coalesce(classifica_pai_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(descricao));
create index if not exists parceiros_classifica_pai_idx on public.parceiros_classifica (classifica_pai_id);

grant select, insert, update, delete on public.parceiros_classifica to authenticated;
grant all on public.parceiros_classifica to service_role;

-- Carimbo de criação/alteração
create or replace function public.parceiros_classifica_carimbo()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now(); new.dt_criacao := now();
    new.criado_por := coalesce(new.criado_por, new.alterado_por, auth.uid());
  end if;
  new.updated_at := now();
  new.alterado_por := coalesce(auth.uid(), new.alterado_por);
  return new;
end $$;
drop trigger if exists trg_parceiros_classifica_carimbo on public.parceiros_classifica;
create trigger trg_parceiros_classifica_carimbo before insert or update on public.parceiros_classifica
  for each row execute function public.parceiros_classifica_carimbo();

-- Impede ciclos (A -> B -> A)
create or replace function public.parceiros_classifica_sem_ciclo()
returns trigger language plpgsql set search_path = public as $$
declare atual uuid := new.classifica_pai_id; passos int := 0;
begin
  while atual is not null loop
    if atual = new.id then raise exception 'Classificação não pode ser filha dela mesma.'; end if;
    select classifica_pai_id into atual from public.parceiros_classifica where id = atual;
    passos := passos + 1; exit when passos > 50;
  end loop;
  return new;
end $$;
drop trigger if exists trg_parceiros_classifica_ciclo on public.parceiros_classifica;
create trigger trg_parceiros_classifica_ciclo before insert or update of classifica_pai_id on public.parceiros_classifica
  for each row execute function public.parceiros_classifica_sem_ciclo();

-- RLS: isolamento por empresa do usuário logado (mesmo padrão do isolamento existente)
alter table public.parceiros_classifica enable row level security;
drop policy if exists parceiros_classifica_empresa on public.parceiros_classifica;
create policy parceiros_classifica_empresa on public.parceiros_classifica
  for all to authenticated
  using (public.app_is_master() or empresa_id = public.app_usuario_empresa_id())
  with check (public.app_is_master() or empresa_id = public.app_usuario_empresa_id());

-- Auditoria LGPD (se a função genérica do script atendeai-auditoria-lgpd.sql existir)
do $$ begin
  if exists (select 1 from pg_proc where proname = 'fn_gravar_auditoria') then
    execute 'drop trigger if exists trg_auditoria on public.parceiros_classifica';
    execute 'create trigger trg_auditoria after insert or update or delete on public.parceiros_classifica for each row execute function public.fn_gravar_auditoria()';
  end if;
end $$;

-- 2) Vínculo no parceiro
alter table public.parceiros add column if not exists classificacao_id uuid
  references public.parceiros_classifica(id) on delete set null;
create index if not exists parceiros_classificacao_idx on public.parceiros (classificacao_id);

-- 3) Geolocalização
alter table public.parceiros add column if not exists latitude numeric(10,7);
alter table public.parceiros add column if not exists longitude numeric(10,7);
alter table public.empresas  add column if not exists latitude numeric(10,7);
alter table public.empresas  add column if not exists longitude numeric(10,7);

-- 4) Tipo de pessoa em Empresas (Jurídica por padrão)
alter table public.empresas add column if not exists tipo_pessoa text not null default 'Jurídica'
  check (tipo_pessoa in ('Jurídica','Física'));
alter table public.parceiros alter column tipo_pessoa set default 'Jurídica';
