-- Exclusão de mensagens (soft delete)
alter table public.atendimentos_mensagem add column if not exists oculta_para_atendente boolean not null default false;
alter table public.atendimentos_mensagem add column if not exists apagada_para_todos boolean not null default false;
alter table public.atendimentos_mensagem add column if not exists message_id_zapi text;
notify pgrst, 'reload schema';
