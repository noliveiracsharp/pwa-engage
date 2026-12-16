alter table public.empresas_instancias add column if not exists tipo_envio text not null default 'zapi_direto' check (tipo_envio in ('zapi_direto','n8n_webhook'));
alter table public.empresas_instancias add column if not exists n8n_webhook_url text;
alter table public.atendimentos_mensagem add column if not exists status_envio text;
