-- Tarefas direto no Espaço/Pasta/Lista (estilo ClickUp), sem precisar de projeto.
alter table public.projetos_tarefas add column if not exists espaco_id uuid references public.projetos_espacos(id) on delete set null;
alter table public.projetos_tarefas add column if not exists status_id uuid references public.projetos_status(id) on delete set null;
alter table public.projetos_tarefas alter column projeto_id drop not null;
create index if not exists projetos_tarefas_espaco_idx on public.projetos_tarefas(espaco_id);
create index if not exists projetos_tarefas_status_idx on public.projetos_tarefas(status_id);

-- Ao excluir um espaço, as tarefas soltas dele continuam existindo (sem espaço).
notify pgrst, 'reload schema';
