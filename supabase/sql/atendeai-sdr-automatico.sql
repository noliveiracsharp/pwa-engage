-- Atende.ai — SDR: disparo automático diário (seg a sex, 09:00 de Brasília).
-- Pré-requisitos: atendeai-sdr-abordagem.sql e a função cobranca-regua v7 publicada.
-- Troque SEU_PROJETO e SUA_SENHA_DO_MOTOR (a mesma COBRANCA_CRON_TOKEN da régua de cobrança).
BEGIN;
ALTER TABLE public.sdr_cadencia_config
  ADD COLUMN IF NOT EXISTS auto_ativo boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS ultima_execucao date,
  ADD COLUMN IF NOT EXISTS ultimo_resultado jsonb;
COMMIT;

create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule(jobname) from cron.job where jobname = 'sdr-abordagem-diaria';
select cron.schedule(
  'sdr-abordagem-diaria',
  '0 12 * * 1-5', -- 12:00 UTC = 09:00 em Brasília
  $$
  select net.http_post(
    url := 'https://SEU_PROJETO.supabase.co/functions/v1/cobranca-regua',
    headers := '{"Content-Type":"application/json","x-cron-token":"SUA_SENHA_DO_MOTOR"}'::jsonb,
    body := '{"acao":"sdr_cron"}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);
