-- Atende.ai — CRM Fase 3: meta mensal por vendedor e probabilidade por etapa
alter table public.usuarios add column if not exists meta_mensal numeric(14,2) not null default 0;
alter table public.kanban_etapas add column if not exists probabilidade integer
  check (probabilidade is null or probabilidade between 0 and 100);
