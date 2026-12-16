-- Atende.ai — CRM Fase 1: origem do lead, motivo de perda e próxima ação na Oferta
alter table public.orcamentos
  add column if not exists origem_lead text,
  add column if not exists motivo_perda text,
  add column if not exists motivo_perda_obs text,
  add column if not exists proxima_acao_tipo text,
  add column if not exists proxima_acao_em timestamptz,
  add column if not exists proxima_acao_obs text;

create index if not exists orcamentos_proxima_acao_idx on public.orcamentos (empresa_id, proxima_acao_em);
