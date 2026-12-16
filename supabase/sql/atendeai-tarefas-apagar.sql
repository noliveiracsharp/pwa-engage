-- Permite que quem criou a tarefa (para si ou para outra pessoa) possa apagá-la.
grant delete on public.tarefas_usuarios to authenticated;

drop policy if exists tarefas_usuarios_apagar_criador on public.tarefas_usuarios;
create policy tarefas_usuarios_apagar_criador on public.tarefas_usuarios
  for delete to authenticated
  using (criado_por = auth.uid());

-- Necessário para a outra pessoa ver a tarefa sumir na hora.
alter table public.tarefas_usuarios replica identity full;
