-- ConectCon HUB · Nome no atendimento
-- Cada usuário pode definir o nome que o cliente vê no Atendimento (WhatsApp, chamadas e
-- chamados do condomínio). Em branco, o sistema usa o nome do cadastro. Idempotente.
-- Não altera mensagens já enviadas nem o nome real usado em notas internas e relatórios.

begin;

alter table public.usuarios add column if not exists nome_atendimento text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'usuarios_nome_atendimento_tamanho'
                   and conrelid = 'public.usuarios'::regclass) then
    alter table public.usuarios add constraint usuarios_nome_atendimento_tamanho
      check (nome_atendimento is null or char_length(nome_atendimento) <= 40);
  end if;
end $$;

comment on column public.usuarios.nome_atendimento is
  'Nome mostrado ao cliente no Atendimento; nulo = usa o nome do cadastro.';

-- Meus Dados (inclusive de quem não edita a tabela diretamente) passa a gravar o campo.
create or replace function public.meu_usuario_salvar(p_dados jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text;
begin
  if auth.uid() is null then raise exception 'Não autenticado'; end if;
  select u.id::text into v_id from public.usuarios u
  where u.id::text = auth.uid()::text
     or lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '#'))
  order by (u.id::text = auth.uid()::text) desc limit 1;
  if v_id is null then raise exception 'Cadastro não encontrado'; end if;

  update public.usuarios set
    nome  = coalesce(nullif(trim(p_dados ->> 'nome'), ''), nome),
    foto  = case when p_dados ? 'foto' then nullif(p_dados ->> 'foto', '') else foto end,
    cpf   = case when p_dados ? 'cpf' then nullif(p_dados ->> 'cpf', '') else cpf end,
    cargo = case when p_dados ? 'cargo' then nullif(p_dados ->> 'cargo', '') else cargo end
  where id::text = v_id;

  if p_dados ? 'telefone' and exists (select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'usuarios' and column_name = 'telefone') then
    execute 'update public.usuarios set telefone = $1 where id::text = $2'
      using nullif(p_dados ->> 'telefone', ''), v_id;
  end if;
  if p_dados ? 'telefone' and exists (select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'usuarios' and column_name = 'celular') then
    execute 'update public.usuarios set celular = $1 where id::text = $2'
      using nullif(p_dados ->> 'telefone', ''), v_id;
  end if;

  -- Nome no atendimento (conectcon-usuarios-nome-atendimento.sql): em branco volta a valer o nome.
  if p_dados ? 'nome_atendimento' and exists (select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'usuarios' and column_name = 'nome_atendimento') then
    execute 'update public.usuarios set nome_atendimento = $1 where id::text = $2'
      using nullif(left(btrim(regexp_replace(regexp_replace(coalesce(p_dados ->> 'nome_atendimento', ''), '[*_~`]', '', 'g'), '\s+', ' ', 'g')), 40), ''), v_id;
  end if;

  return public.meu_usuario();
end;
$$;

revoke all on function public.meu_usuario_salvar(jsonb) from public, anon;
grant execute on function public.meu_usuario_salvar(jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
