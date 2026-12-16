-- Libera participantes do canal a marcar mensagens como lidas (✓✓)
drop policy if exists chat_interno_marcar_lida on public.chat_interno_mensagens;
create policy chat_interno_marcar_lida on public.chat_interno_mensagens
  for update to authenticated
  using (exists (select 1 from public.chat_interno_participantes p
                 where p.canal_id = chat_interno_mensagens.canal_id and p.usuario_id = auth.uid()))
  with check (exists (select 1 from public.chat_interno_participantes p
                 where p.canal_id = chat_interno_mensagens.canal_id and p.usuario_id = auth.uid()));
notify pgrst, 'reload schema';
