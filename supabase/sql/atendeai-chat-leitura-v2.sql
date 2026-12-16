-- Atende.ai — Confirmação de leitura (✓✓) no Chat da equipe. Pode rodar mais de uma vez.
drop policy if exists chat_interno_ler on public.chat_interno_mensagens;
create policy chat_interno_ler on public.chat_interno_mensagens
  for select to authenticated
  using (
    exists (select 1 from public.chat_interno_participantes p
             where p.canal_id = chat_interno_mensagens.canal_id and p.usuario_id = auth.uid())
    or remetente_id = auth.uid()
    or public.app_is_master()
  );

drop policy if exists chat_interno_marcar_lida on public.chat_interno_mensagens;
create policy chat_interno_marcar_lida on public.chat_interno_mensagens
  for update to authenticated
  using (exists (select 1 from public.chat_interno_participantes p
                  where p.canal_id = chat_interno_mensagens.canal_id and p.usuario_id = auth.uid()))
  with check (true);

create or replace function public.chat_interno_marcar_canal_lido(p_canal_id uuid, p_usuario_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_usuario_id <> auth.uid() then return; end if;
  if not exists (select 1 from public.chat_interno_participantes
                  where canal_id = p_canal_id and usuario_id = auth.uid()) then return; end if;
  update public.chat_interno_mensagens
     set lida_por = case
       when lida_por is null or jsonb_typeof(lida_por) <> 'array' then jsonb_build_array(p_usuario_id::text)
       else lida_por || jsonb_build_array(p_usuario_id::text) end
   where canal_id = p_canal_id
     and remetente_id <> p_usuario_id
     and (lida_por is null or jsonb_typeof(lida_por) <> 'array' or not (lida_por ? p_usuario_id::text));
end $$;

revoke all on function public.chat_interno_marcar_canal_lido(uuid, uuid) from public;
grant execute on function public.chat_interno_marcar_canal_lido(uuid, uuid) to authenticated;

alter table public.chat_interno_mensagens replica identity full;
notify pgrst, 'reload schema';
