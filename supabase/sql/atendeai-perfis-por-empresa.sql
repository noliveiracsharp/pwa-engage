-- Atende.ai — Perfis por empresa + Administrador automático em novas empresas
-- Rode inteiro no SQL Editor. Seguro: não apaga nada e não muda IDs de perfis,
-- então usuários e permissões (tabela menu) continuam vinculados como estão.

begin;

-- 1. Coluna empresa_id
alter table public.perfil add column if not exists empresa_id uuid references public.empresas(id) on delete cascade;
create index if not exists perfil_empresa_idx on public.perfil (empresa_id);

-- 2. Migração: todos os perfis atuais (exceto Master) passam para a empresa atual
update public.perfil
   set empresa_id = '04b99b3f-d612-499e-992f-572efcf30017'::uuid
 where empresa_id is null
   and coalesce(ordem, 1) > 0
   and coalesce(descricao, '') not ilike '%master%';

-- 3. Função que cria o Administrador com todas as funções liberadas
create or replace function public.provisionar_admin_empresa(p_empresa_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_perfil uuid;
begin
  select id into v_perfil from public.perfil
   where empresa_id = p_empresa_id and lower(descricao) = 'administrador' limit 1;
  if v_perfil is null then
    insert into public.perfil (descricao, ordem, status, empresa_id)
    values ('Administrador', 1, true, p_empresa_id)
    returning id into v_perfil;
  end if;

  insert into public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete, status)
  select v_perfil, f.id, true, true, true, true, true
    from public.funcoes f
   where f.status is distinct from false
     and not exists (select 1 from public.menu m where m.perfil_id = v_perfil and m.funcoes_id = f.id);

  return v_perfil;
end $$;

-- 4. Trigger: toda nova empresa já nasce com o Administrador
create or replace function public.trg_provisionar_empresa_admin()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.provisionar_admin_empresa(new.id);
  return new;
end $$;

drop trigger if exists trg_provisionar_empresa_admin on public.empresas;
create trigger trg_provisionar_empresa_admin
  after insert on public.empresas
  for each row execute function public.trg_provisionar_empresa_admin();

-- 5. Outras empresas já cadastradas que ainda não têm nenhum perfil próprio
select public.provisionar_admin_empresa(e.id)
  from public.empresas e
 where e.id <> '04b99b3f-d612-499e-992f-572efcf30017'::uuid
   and not exists (select 1 from public.perfil p where p.empresa_id = e.id);

commit;

-- Conferência: deve sobrar só o Master sem empresa
-- select id, descricao, ordem, empresa_id from public.perfil order by empresa_id nulls first, ordem;
