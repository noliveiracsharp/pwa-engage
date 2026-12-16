-- Atende.ai — Chat interno da equipe
create table if not exists public.chat_interno_mensagens (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid references public.empresas(id) on delete cascade,
  remetente_id uuid not null,
  destinatario_id uuid not null,
  mensagem text,
  url_midia text,
  nome_arquivo text,
  tipo_midia text,
  lida boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists chat_interno_par_idx on public.chat_interno_mensagens (remetente_id, destinatario_id, created_at);

grant select, insert, update, delete on public.chat_interno_mensagens to authenticated;
grant all on public.chat_interno_mensagens to service_role;

alter table public.chat_interno_mensagens enable row level security;

drop policy if exists chat_interno_ler on public.chat_interno_mensagens;
create policy chat_interno_ler on public.chat_interno_mensagens for select to authenticated
  using (remetente_id = auth.uid() or destinatario_id = auth.uid());

drop policy if exists chat_interno_enviar on public.chat_interno_mensagens;
create policy chat_interno_enviar on public.chat_interno_mensagens for insert to authenticated
  with check (remetente_id = auth.uid());

drop policy if exists chat_interno_marcar_lida on public.chat_interno_mensagens;
create policy chat_interno_marcar_lida on public.chat_interno_mensagens for update to authenticated
  using (destinatario_id = auth.uid());

-- Tempo real
do $$ begin
  alter publication supabase_realtime add table public.chat_interno_mensagens;
exception when duplicate_object then null; end $$;
