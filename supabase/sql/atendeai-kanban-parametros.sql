-- Atende.ai: parâmetros do Kanban, temperatura da Oferta e checklist de saída
alter table public.kanban_nome add column if not exists exibir_totais boolean;
alter table public.kanban_nome add column if not exists habilitar_temperatura boolean;
alter table public.orcamentos add column if not exists temperatura text check (temperatura in ('frio','morno','quente'));
alter table public.kanban_etapas add column if not exists exige_checklist_saida boolean not null default false;
alter table public.kanban_etapas add column if not exists checklist_saida_template_id uuid;
notify pgrst, 'reload schema';
