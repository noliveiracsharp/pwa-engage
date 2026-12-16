-- Atende.ai: Atendimentos em tempo real + anexos (rodar no SQL Editor; idempotente)
do $$ begin
  begin alter publication supabase_realtime add table public.atendimentos; exception when others then null; end;
  begin alter publication supabase_realtime add table public.atendimentos_mensagem; exception when others then null; end;
  begin alter publication supabase_realtime add table public.atendimentos_participantes; exception when others then null; end;
  begin alter publication supabase_realtime add table public.atendimentos_etiqueta; exception when others then null; end;
end $$;

alter table public.atendimentos_mensagem add column if not exists msg_interna boolean not null default false;
alter table public.atendimentos_mensagem add column if not exists instancia_id uuid;
alter table public.atendimentos_mensagem add column if not exists midia_url text;
alter table public.atendimentos_mensagem add column if not exists nome_arquivo text;

grant select, insert, update, delete on public.atendimentos, public.atendimentos_mensagem,
  public.atendimentos_participantes, public.atendimentos_etiqueta to authenticated;

insert into storage.buckets (id, name, public) values ('atendimentos','atendimentos', true)
on conflict (id) do nothing;
drop policy if exists "atendimentos_upload" on storage.objects;
create policy "atendimentos_upload" on storage.objects for insert to authenticated with check (bucket_id = 'atendimentos');
drop policy if exists "atendimentos_read" on storage.objects;
create policy "atendimentos_read" on storage.objects for select using (bucket_id = 'atendimentos');
