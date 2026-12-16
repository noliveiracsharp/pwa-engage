-- Guarda se o recebimento da Z-API foi ativado (botão verde em Canais & Instâncias)
alter table public.empresas_instancias add column if not exists webhook_ativo boolean not null default false;
