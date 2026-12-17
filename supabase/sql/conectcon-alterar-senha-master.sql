-- ============================================================
-- ConectCon — Alterar senha de usuários (tela Usuários) — v3
-- Rode inteiro no SQL Editor. Pode rodar várias vezes.
-- Substitui atendeai-alterar-senha.sql e atendeai-alterar-senha_v2.sql.
--
-- Quem pode alterar a senha de outra pessoa:
--   * Master (perfil de ordem 0): de qualquer usuário, sem depender do menu.
--   * Quem tem "Alterar" na tela /usuarios: só de usuários da própria empresa
--     ou de empresas que a dele cadastrou/administra, e nunca de um Master.
--   * Qualquer usuário: a própria senha.
-- ============================================================
create extension if not exists pgcrypto;

-- Devolve NULL quando a troca é permitida, ou o motivo da recusa.
create or replace function public._senha_motivo_recusa(p_user_id uuid)
returns text
language plpgsql stable security definer
set search_path = public
as $$
declare
  eu record;
  alvo record;
begin
  if auth.uid() is null then return 'Não autenticado'; end if;
  if p_user_id is null then return 'Usuário não informado'; end if;
  if auth.uid() = p_user_id then return null; end if;

  select u.id, u.empresa_id, u.perfil_id,
         coalesce(p.ordem = 0 or p.descricao ilike '%master%', false) as master
    into eu
    from public.usuarios u
    left join public.perfil p on p.id = u.perfil_id
   where u.id::text = auth.uid()::text
      or to_jsonb(u) ->> 'auth_user_id' = auth.uid()::text
      or lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
   order by (u.id::text = auth.uid()::text) desc
   limit 1;
  if not found then return 'Sem permissão para alterar senhas'; end if;
  if eu.master then return null; end if;

  if not exists (
    select 1
      from public.menu m
      join public.funcoes f
        on f.id::text = coalesce(to_jsonb(m) ->> 'funcao_id', to_jsonb(m) ->> 'funcoes_id')
     where m.perfil_id = eu.perfil_id
       and f.path = '/usuarios'
       and coalesce(m.can_update, false)
       and coalesce(m.status, true)
  ) then
    return 'Sem permissão para alterar senhas';
  end if;

  select u.empresa_id,
         coalesce(p.ordem = 0 or p.descricao ilike '%master%', false) as master
    into alvo
    from public.usuarios u
    left join public.perfil p on p.id = u.perfil_id
   where u.id = p_user_id;
  if not found then return 'Usuário não encontrado'; end if;
  if alvo.master then return 'Somente o Master altera a senha de outro Master'; end if;

  if alvo.empresa_id is null or eu.empresa_id is null or not (
    alvo.empresa_id = eu.empresa_id
    or exists (
      select 1 from public.empresas e
       where e.id = alvo.empresa_id
         and eu.empresa_id::text in (to_jsonb(e) ->> 'empresa_pai_id', to_jsonb(e) ->> 'administradora_id'))
  ) then
    return 'Você só pode alterar senhas de usuários da sua empresa';
  end if;

  return null;
end;
$$;

revoke all on function public._senha_motivo_recusa(uuid) from public, anon, authenticated;

create or replace function public.admin_set_user_password(p_user_id uuid, p_password text)
returns void
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  motivo text;
begin
  motivo := public._senha_motivo_recusa(p_user_id);
  if motivo is not null then
    raise exception '%', motivo;
  end if;
  if length(coalesce(p_password, '')) < 6 then
    raise exception 'A senha deve ter pelo menos 6 caracteres';
  end if;

  update auth.users
     set encrypted_password = crypt(p_password, gen_salt('bf')),
         updated_at = now()
   where id = p_user_id;
  if not found then
    raise exception 'Usuário de acesso não encontrado';
  end if;
end;
$$;

revoke all on function public.admin_set_user_password(uuid, text) from public, anon;
grant execute on function public.admin_set_user_password(uuid, text) to authenticated;
