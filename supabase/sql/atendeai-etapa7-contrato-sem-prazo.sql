-- Atende.ai — Etapa 7: mensalidades contínuas para contratos sem prazo de término
-- Mantém sempre 12 mensalidades à frente para Ofertas com prazo_indeterminado = true.
-- Copia o valor/pagador da última mensalidade (respeita reajustes já aplicados).
-- Para de gerar quando a Oferta é desmarcada, encerrada (contrato_encerrado_em) ou perdida/cancelada.

ALTER TABLE public.orcamentos ADD COLUMN IF NOT EXISTS prazo_indeterminado boolean NOT NULL DEFAULT false;
ALTER TABLE public.orcamentos ADD COLUMN IF NOT EXISTS contrato_encerrado_em date;

CREATE OR REPLACE FUNCTION public.mensalidades_estender()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  o record; ult record; prox date; n int; total int := 0;
  limite date := (date_trunc('month', current_date) + interval '12 months')::date;
BEGIN
  FOR o IN
    SELECT id, numero FROM orcamentos
    WHERE prazo_indeterminado = true AND contrato_encerrado_em IS NULL
      AND coalesce(motivo_perda, '') = ''
  LOOP
    LOOP
      SELECT max(vencimento) AS venc, max(parcela_n) AS pn INTO ult
        FROM financeiro_titulos
       WHERE origem_tipo = 'oferta' AND origem_id = o.id AND categoria = 'Mensalidade de contrato';
      EXIT WHEN ult.venc IS NULL OR ult.venc >= limite;
      prox := (ult.venc + interval '1 month')::date;
      SELECT count(DISTINCT vencimento) + 1 INTO n FROM financeiro_titulos
       WHERE origem_tipo = 'oferta' AND origem_id = o.id AND categoria = 'Mensalidade de contrato';
      INSERT INTO financeiro_titulos (empresa_id, tipo, descricao, categoria, vencimento, valor, status,
             parceiro_id, cliente_atendido_id, conta_bancaria_id, origem_tipo, origem_id, oferta_id, parcela_n)
      SELECT t.empresa_id, t.tipo, 'Oferta ' || coalesce(o.numero::text, '') || ' — Mensalidade ' || n,
             t.categoria, prox, t.valor, 'aberto', t.parceiro_id, t.cliente_atendido_id, t.conta_bancaria_id,
             'oferta', o.id, t.oferta_id, coalesce(ult.pn, 0) + row_number() OVER ()
        FROM financeiro_titulos t
       WHERE t.origem_tipo = 'oferta' AND t.origem_id = o.id AND t.categoria = 'Mensalidade de contrato'
         AND t.vencimento = ult.venc
         AND NOT EXISTS (SELECT 1 FROM financeiro_titulos x
              WHERE x.origem_tipo = 'oferta' AND x.origem_id = o.id AND x.categoria = t.categoria
                AND x.vencimento = prox AND x.parceiro_id IS NOT DISTINCT FROM t.parceiro_id);
      total := total + 1;
    END LOOP;
  END LOOP;
  RETURN total;
END $$;

REVOKE ALL ON FUNCTION public.mensalidades_estender() FROM public, anon, authenticated;

CREATE EXTENSION IF NOT EXISTS pg_cron;
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'mensalidades-estender';
SELECT cron.schedule('mensalidades-estender', '0 6 * * *', 'SELECT public.mensalidades_estender();');

-- Executa uma vez agora e mostra quantos meses foram lançados.
SELECT public.mensalidades_estender() AS meses_lancados;
