-- Tipo de cada item da árvore de Projetos: espaco | projeto | pasta | lista
alter table public.projetos_espacos add column if not exists tipo text not null default 'espaco';
alter table public.projetos_espacos drop constraint if exists projetos_espacos_tipo_chk;
alter table public.projetos_espacos add constraint projetos_espacos_tipo_chk check (tipo in ('espaco','projeto','pasta','lista'));
-- Itens existentes: raiz = espaco; sem filhos e abaixo de outro = lista; demais filhos = projeto
update public.projetos_espacos e set tipo = case
  when e.espaco_pai_id is null then 'espaco'
  when not exists (select 1 from public.projetos_espacos f where f.espaco_pai_id = e.id) then 'lista'
  else 'projeto' end
where e.tipo = 'espaco';
notify pgrst, 'reload schema';
