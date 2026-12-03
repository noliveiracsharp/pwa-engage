-- Limpeza segura de uma importação de fatura de cartão (Contas a Pagar).
-- Rode por etapas no SQL Editor. Nada é apagado na ETAPA 1.

-- ETAPA 1 — Lista os lotes de importação de cartão (cada lote = mesmo minuto de criação).
select date_trunc('minute', created_at) as lote,
       count(*) as lancamentos,
       sum(valor) as total,
       min(vencimento) as primeiro_venc,
       max(vencimento) as ultimo_venc,
       count(*) filter (where status = 'pago') as pagos
from public.financeiro_titulos
where tipo = 'pagar' and cartao_id is not null and forma_pagamento = 'Cartão de crédito'
  and created_at > now() - interval '30 days'
group by 1 order by 1 desc;

-- ETAPA 2 — Confira os lançamentos do lote escolhido (troque a data/hora pelo "lote" da etapa 1).
select id, descricao, vencimento, valor, status
from public.financeiro_titulos
where tipo = 'pagar' and cartao_id is not null and forma_pagamento = 'Cartão de crédito'
  and date_trunc('minute', created_at) = timestamptz '2026-12-01 10:00:00-03'
order by vencimento, descricao;

-- ETAPA 3 — Apaga SOMENTE o lote escolhido (mesma data/hora da etapa 2).
-- Itens de rateio do título são apagados antes, se existirem.
begin;
delete from public.financeiro_titulos_itens
 where titulo_id in (select id from public.financeiro_titulos
   where tipo = 'pagar' and cartao_id is not null and forma_pagamento = 'Cartão de crédito'
     and date_trunc('minute', created_at) = timestamptz '2026-12-01 10:00:00-03');
delete from public.financeiro_titulos
 where tipo = 'pagar' and cartao_id is not null and forma_pagamento = 'Cartão de crédito'
   and date_trunc('minute', created_at) = timestamptz '2026-12-01 10:00:00-03';
commit;
