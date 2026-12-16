-- Permite alterar a senha de usuários pela tela /usuarios.
-- Só executa se quem chama tiver can_update na tela /usuarios (tabela menu do seu perfil).
create extension if not exists pgcrypto;

create or replace function public.admin_set_user_password(p_user_id uuid, p_password text)
returns void
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
begin
  if auth.uid() is null then
    raise exception 'Não autenticado';
  end if;
  if length(coalesce(p_password,'')) < 6 then
    raise exception 'A senha deve ter pelo menos 6 caracteres';
  end if;
  if auth.uid() <> p_user_id and not exists (
    select 1
    from public.usuarios u
    join public.menu m on m.perfil_id = u.perfil_id
    join public.funcoes f
      on f.id::text = coalesce(to_jsonb(m)->>'funcao_id', to_jsonb(m)->>'funcoes_id')
    where u.id = auth.uid()
      and f.path = '/usuarios'
      and coalesce(m.can_update, false)
      and coalesce(m.status, true)
  ) then
    raise exception 'Sem permissão para alterar senhas';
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
