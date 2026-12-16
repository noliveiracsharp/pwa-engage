-- Permite ativar/inativar perfis de acesso
alter table public.perfil add column if not exists status boolean not null default true;
