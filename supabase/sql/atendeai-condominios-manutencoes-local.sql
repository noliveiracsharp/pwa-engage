-- Manutenções: local (área comum / onde) próprio nos planos preventivos.
-- Idempotente: pode rodar de novo. Não altera dados existentes.
-- As ordens de serviço já possuem a coluna "local".
alter table public.manutencao_planos add column if not exists local text;
notify pgrst, 'reload schema';
