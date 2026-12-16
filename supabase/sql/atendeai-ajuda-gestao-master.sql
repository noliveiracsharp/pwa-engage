-- Central de Ajuda: gestão de guias e prints SOMENTE pelo perfil Master (ordem = 0)
create table if not exists public.ajuda_artigos (
  id uuid primary key default gen_random_uuid(),
  modulo text not null default 'Primeiros passos',
  titulo text not null,
  resumo text,
  rota text,
  perfil text,
  conteudo text,
  dica text,
  video_url text,
  tags text,
  ordem int not null default 0,
  publicado boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.ajuda_artigos add column if not exists imagem_url text;
-- chave = id do guia oficial que este registro personaliza (vazio = guia novo)
alter table public.ajuda_artigos add column if not exists chave text;
create unique index if not exists ajuda_artigos_chave_uk on public.ajuda_artigos (chave) where chave is not null;

grant select on public.ajuda_artigos to authenticated;
grant insert, update, delete on public.ajuda_artigos to authenticated;
alter table public.ajuda_artigos enable row level security;

drop policy if exists ajuda_artigos_ler on public.ajuda_artigos;
create policy ajuda_artigos_ler on public.ajuda_artigos for select to authenticated
  using (publicado or public.app_is_master());
drop policy if exists ajuda_artigos_master on public.ajuda_artigos;
create policy ajuda_artigos_master on public.ajuda_artigos for all to authenticated
  using (public.app_is_master()) with check (public.app_is_master());

-- Bucket público de prints
insert into storage.buckets (id, name, public) values ('ajuda_midias', 'ajuda_midias', true)
on conflict (id) do update set public = true;

drop policy if exists ajuda_midias_ler on storage.objects;
create policy ajuda_midias_ler on storage.objects for select using (bucket_id = 'ajuda_midias');
drop policy if exists ajuda_midias_master_ins on storage.objects;
create policy ajuda_midias_master_ins on storage.objects for insert to authenticated
  with check (bucket_id = 'ajuda_midias' and public.app_is_master());
drop policy if exists ajuda_midias_master_upd on storage.objects;
create policy ajuda_midias_master_upd on storage.objects for update to authenticated
  using (bucket_id = 'ajuda_midias' and public.app_is_master());
drop policy if exists ajuda_midias_master_del on storage.objects;
create policy ajuda_midias_master_del on storage.objects for delete to authenticated
  using (bucket_id = 'ajuda_midias' and public.app_is_master());

notify pgrst, 'reload schema';
