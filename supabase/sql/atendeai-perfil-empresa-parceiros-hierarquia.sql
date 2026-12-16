-- Atende.ai — Perfis por empresa + Hierarquia de Parceiros
-- Rode inteiro no SQL Editor.

-- ============ 1. PERFIS POR EMPRESA ============
alter table public.perfil add column if not exists empresa_id uuid references public.empresas(id) on delete cascade;
create index if not exists perfil_empresa_idx on public.perfil (empresa_id);

-- Perfis existentes (inclusive Master, ordem 0) ficam globais (empresa_id null) = modelos visíveis a todos.
alter table public.perfil enable row level security;
drop policy if exists perfil_leitura on public.perfil;
drop policy if exists perfil_escrita on public.perfil;
drop policy if exists isolamento_empresa on public.perfil;

create policy perfil_leitura on public.perfil for select to authenticated
  using (empresa_id is null or public.app_is_master() or empresa_id = public.app_usuario_empresa_id());

-- Só o Master altera perfis globais; cada empresa altera os seus.
create policy perfil_escrita on public.perfil for all to authenticated
  using (public.app_is_master() or (empresa_id is not null and empresa_id = public.app_usuario_empresa_id()))
  with check (public.app_is_master() or (empresa_id is not null and empresa_id = public.app_usuario_empresa_id()));

grant select, insert, update, delete on public.perfil to authenticated;

-- ============ 2. HIERARQUIA DE PARCEIROS ============
alter table public.parceiros add column if not exists parceiro_pai_id uuid;
alter table public.parceiros add column if not exists tipo_hierarquia text not null default 'independente';

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'parceiros_pai_fk') then
    alter table public.parceiros add constraint parceiros_pai_fk
      foreign key (parceiro_pai_id) references public.parceiros(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'parceiros_tipo_hierarquia_chk') then
    alter table public.parceiros add constraint parceiros_tipo_hierarquia_chk
      check (tipo_hierarquia in ('independente','matriz','filial','cliente'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'parceiros_pai_diferente_chk') then
    alter table public.parceiros add constraint parceiros_pai_diferente_chk check (parceiro_pai_id is null or parceiro_pai_id <> id);
  end if;
end $$;

create index if not exists parceiros_pai_idx on public.parceiros (parceiro_pai_id);

-- Classifica os registros existentes
update public.parceiros set tipo_hierarquia = 'filial'
  where parceiro_pai_id is not null and tipo_hierarquia = 'independente';
update public.parceiros p set tipo_hierarquia = 'matriz'
  where tipo_hierarquia = 'independente' and exists (select 1 from public.parceiros f where f.parceiro_pai_id = p.id);

-- Impede ciclos (A → B → A)
create or replace function public.parceiros_sem_ciclo() returns trigger
language plpgsql set search_path = public as $$
declare atual uuid := new.parceiro_pai_id; passos int := 0;
begin
  while atual is not null loop
    if atual = new.id then raise exception 'Hierarquia inválida: o parceiro não pode ser pai de si mesmo.'; end if;
    select parceiro_pai_id into atual from public.parceiros where id = atual;
    passos := passos + 1;
    exit when passos > 50;
  end loop;
  return new;
end $$;

drop trigger if exists parceiros_sem_ciclo on public.parceiros;
create trigger parceiros_sem_ciclo before insert or update of parceiro_pai_id on public.parceiros
  for each row execute function public.parceiros_sem_ciclo();
