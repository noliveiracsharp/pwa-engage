-- Atende.ai — garante as colunas de situação cadastral (Receita Federal) em parceiros
alter table public.parceiros add column if not exists situacao_cadastral text;
alter table public.parceiros add column if not exists motivo_situacao_cadastral text;
alter table public.parceiros add column if not exists data_inicio_atividade text;
alter table public.parceiros add column if not exists porte text;
alter table public.parceiros add column if not exists natureza_juridica text;
alter table public.parceiros add column if not exists capital_social text;
alter table public.parceiros add column if not exists cnae_principal_codigo text;
alter table public.parceiros add column if not exists cnae_principal_descricao text;
create index if not exists parceiros_situacao_idx on public.parceiros (situacao_cadastral);
notify pgrst, 'reload schema';
