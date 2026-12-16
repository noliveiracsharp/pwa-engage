-- Exclusão sincronizada do login (auth.users) e limpeza de logins órfãos.
-- Só executa para quem tem can_delete (exclusão) ou can_create (limpeza) na tela /usuarios.

create or replace function public.usuarios_pode(p_acao text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.usuarios u
    join public.menu m on m.perfil_id = u.perfil_id
    join public.funcoes f
      on f.id::text = coalesce(to_jsonb(m)->>'funcao_id', to_jsonb(m)->>'funcoes_id')
    where u.id = auth.uid()
      and f.path = '/usuarios'
      and coalesce(m.status, true)
      and case p_acao
            when 'delete' then coalesce(m.can_delete, false)
            when 'create' then coalesce(m.can_create, false)
            else false
          end
  )
  or exists (
    select 1 from public.usuarios u join public.perfil p on p.id = u.perfil_id
    where u.id = auth.uid() and p.ordem = 0
  );
$$;

-- Remove o login de um usuário já excluído da tabela usuarios.
create or replace function public.admin_delete_auth_user(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if auth.uid() is null then raise exception 'Não autenticado'; end if;
  if p_user_id = auth.uid() then raise exception 'Você não pode excluir o próprio acesso'; end if;
  if not public.usuarios_pode('delete') then raise exception 'Sem permissão para excluir usuários'; end if;
  if exists (select 1 from public.usuarios where id = p_user_id) then
    raise exception 'Exclua o cadastro do usuário antes do acesso';
  end if;
  delete from auth.users where id = p_user_id;
end;
$$;

-- Remove login órfão (existe em auth.users mas não em usuarios) pelo e-mail.
-- Retorna true se removeu algo.
create or replace function public.admin_limpar_auth_orfao(p_email text)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'Não autenticado'; end if;
  if not public.usuarios_pode('create') then raise exception 'Sem permissão para cadastrar usuários'; end if;
  select id into v_id from auth.users where lower(email) = lower(trim(p_email));
  if v_id is null then return false; end if;
  if exists (select 1 from public.usuarios where id = v_id) then return false; end if;
  delete from auth.users where id = v_id;
  return true;
end;
$$;

revoke all on function public.usuarios_pode(text) from public, anon;
revoke all on function public.admin_delete_auth_user(uuid) from public, anon;
revoke all on function public.admin_limpar_auth_orfao(text) from public, anon;
grant execute on function public.usuarios_pode(text) to authenticated;
grant execute on function public.admin_delete_auth_user(uuid) to authenticated;
grant execute on function public.admin_limpar_auth_orfao(text) to authenticated;

notify pgrst, 'reload schema';
