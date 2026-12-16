-- ATENÇÃO: o Banco Inter não oferece consulta de DDA pela integração (a chamada responde 405).
-- Não agende esta rotina: o DDA entra pela importação do arquivo CNAB 240 no Inbox DDA.
-- Se já estiver agendada, desligue com: select cron.unschedule('dda-inter-sincronizar');
-- Atende.ai — Sincronização automática do DDA (Banco Inter) às 07:00 e 13:00 (horário de Brasília)
-- Pré-requisitos: tabela financeiro_dda (atendeai-dda.sql) e função banco-cobranca v2 publicada.
-- Troque SEU_PROJETO e SUA_SERVICE_ROLE_KEY antes de rodar (Settings → API).
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobname) from cron.job where jobname = 'dda-inter-sincronizar';

select cron.schedule(
  'dda-inter-sincronizar',
  '0 10,16 * * *', -- UTC = 07:00 e 13:00 em Brasília
  $$
  select net.http_post(
    url := 'https://SEU_PROJETO.supabase.co/functions/v1/banco-cobranca',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer SUA_SERVICE_ROLE_KEY',
      'x-motor-interno', 'SUA_SERVICE_ROLE_KEY'
    ),
    body := '{"acao":"dda_sincronizar"}'::jsonb
  );
  $$
);
