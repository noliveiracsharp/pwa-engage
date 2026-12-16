-- Atende.ai — Estimativa em horas nas tarefas padrão dos templates (idempotente)
alter table public.projetos_tarefas_default
  add column if not exists horas_estimadas numeric(10,2) default 0;

-- Converte estimativas antigas em dias para horas (8h por dia), só onde ainda não há horas.
update public.projetos_tarefas_default
   set horas_estimadas = coalesce(dias_estimados, 0) * 8
 where coalesce(horas_estimadas, 0) = 0 and coalesce(dias_estimados, 0) > 0;
