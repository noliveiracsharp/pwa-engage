-- Permite que cada pessoa apague as próprias mensagens (e arquivos) do Chat da equipe.
grant delete on public.chat_interno_mensagens to authenticated;
drop policy if exists chat_interno_apagar_proprias on public.chat_interno_mensagens;
create policy chat_interno_apagar_proprias on public.chat_interno_mensagens
  for delete to authenticated
  using (remetente_id = auth.uid());

-- Arquivos do chat (pasta interno/) no bucket chat_media
drop policy if exists chat_media_apagar_interno on storage.objects;
create policy chat_media_apagar_interno on storage.objects
  for delete to authenticated
  using (bucket_id = 'chat_media' and name like 'interno/%' and owner = auth.uid());

-- Para a outra pessoa ver a mensagem sumir na hora
alter table public.chat_interno_mensagens replica identity full;
