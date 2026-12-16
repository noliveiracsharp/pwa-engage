-- Atende.ai — SDR: disparo automático diário (seg a sex, 09:00 de Brasília)
-- Já ajustado: projeto kvzxnubbdsbfqzcrrwmg e senha do motor da régua de cobrança.
-- Pode rodar de novo: apaga o agendamento errado e cria o correto.

BEGIN;
ALTER TABLE public.sdr_cadencia_config
  ADD COLUMN IF NOT EXISTS auto_ativo boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS ultima_execucao date,
  ADD COLUMN IF NOT EXISTS ultimo_resultado jsonb;
COMMIT;

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'sdr-abordagem-diaria';

SELECT cron.schedule(
  'sdr-abordagem-diaria',
  '0 12 * * 1-5', -- 12:00 UTC = 09:00 em Brasília
  $$
  SELECT net.http_post(
    url := 'https://kvzxnubbdsbfqzcrrwmg.supabase.co/functions/v1/cobranca-regua',
    headers := '{"Content-Type":"application/json","x-cron-token":"motor_regua_atendeai_2026"}'::jsonb,
    body := '{"acao":"sdr_cron"}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);

-- Conferência: deve aparecer 1 linha
SELECT jobid, jobname, schedule FROM cron.job WHERE jobname = 'sdr-abordagem-diaria';
