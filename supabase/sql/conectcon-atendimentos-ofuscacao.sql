-- Ofuscação de dados sensíveis no chat de atendimentos.
-- Rode no SQL Editor do seu Supabase. Pode rodar de novo sem estragar nada.
--
-- O que faz:
--   1. Cria a tabela que guarda o texto COMPLETO das mensagens que o atendente
--      escolheu ofuscar (e-mail, CPF, CNPJ, telefone, cartão, senha).
--   2. O texto ofuscado é o que fica em atendimentos_mensagem e o que o cliente
--      recebe no WhatsApp; o completo fica aqui, visível só para a equipe.
--   3. Cria fn_lista_atendimentos_mensagem_original (leitura do sistema).
--
-- O Portal do cliente NÃO enxerga esta tabela: ele lê por portal_mensagens,
-- que consulta atendimentos_mensagem. Sem política para anon, o valor completo
-- não sai do lado da equipe.

-- 1) Tabela do texto original -------------------------------------------------
create table if not exists public.atendimentos_mensagem_original (
  mensagem_id   uuid primary key,
  atendimento_id uuid,
  empresa_id     uuid,
  usuario_id     uuid,
  texto          text not null,
  criado_em      timestamptz not null default now()
);

-- Liga ao balão: apagar a mensagem apaga o original junto.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'atendimentos_mensagem_original_mensagem_fkey') then
    alter table public.atendimentos_mensagem_original
      add constraint atendimentos_mensagem_original_mensagem_fkey
      foreign key (mensagem_id) references public.atendimentos_mensagem (id) on delete cascade;
  end if;
end $$;

create index if not exists idx_atend_msg_orig_atend
  on public.atendimentos_mensagem_original (atendimento_id);

-- 2) Permissões ---------------------------------------------------------------
grant select, insert, delete on public.atendimentos_mensagem_original to authenticated;
grant all on public.atendimentos_mensagem_original to service_role;
revoke all on public.atendimentos_mensagem_original from anon;

alter table public.atendimentos_mensagem_original enable row level security;

-- Vê o original quem já vê o balão ofuscado (a RLS de atendimentos_mensagem manda).
drop policy if exists msg_orig_ler on public.atendimentos_mensagem_original;
create policy msg_orig_ler on public.atendimentos_mensagem_original for select to authenticated
  using (exists (select 1 from public.atendimentos_mensagem m where m.id = mensagem_id));

-- Grava quem enviou o balão ofuscado.
drop policy if exists msg_orig_gravar on public.atendimentos_mensagem_original;
create policy msg_orig_gravar on public.atendimentos_mensagem_original for insert to authenticated
  with check (exists (select 1 from public.atendimentos_mensagem m where m.id = mensagem_id));

-- Sem política de UPDATE: o original registrado não é reescrito.
drop policy if exists msg_orig_apagar on public.atendimentos_mensagem_original;
create policy msg_orig_apagar on public.atendimentos_mensagem_original for delete to authenticated
  using (exists (select 1 from public.atendimentos_mensagem m where m.id = mensagem_id));

-- 3) Procedure de leitura do sistema -----------------------------------------
-- SECURITY INVOKER: as políticas acima continuam valendo.
create or replace function public.fn_lista_atendimentos_mensagem_original()
  returns setof public.atendimentos_mensagem_original
  language sql stable security invoker set search_path = public as $f$
  table public.atendimentos_mensagem_original
$f$;

revoke all on function public.fn_lista_atendimentos_mensagem_original() from public, anon;
grant execute on function public.fn_lista_atendimentos_mensagem_original() to authenticated;

notify pgrst, 'reload schema';
