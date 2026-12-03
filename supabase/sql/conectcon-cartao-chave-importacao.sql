-- Cartão de crédito: ponto de partida em Novembro/2026 + trava anti-duplicação da importação de faturas.
-- Rode no SQL Editor. PARTE 1 apaga dados definitivamente — confira a contagem antes do COMMIT.

-- PARTE 1 — Limpeza: todo lançamento de cartão (qualquer data) e todo pagar/receber com vencimento antes de 01/11/2026.
BEGIN;
CREATE TEMP TABLE tmp_expurgo ON COMMIT DROP AS
  SELECT id FROM public.financeiro_titulos
  WHERE cartao_id IS NOT NULL OR vencimento < DATE '2026-11-01';
SELECT count(*) AS titulos_que_serao_apagados FROM tmp_expurgo;
DO $$ DECLARE r record; BEGIN
  -- Apaga primeiro toda tabela que referencia financeiro_titulos (rateio, envios de cobrança, etc.).
  FOR r IN SELECT c.conrelid::regclass AS tabela, a.attname AS coluna
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.confrelid = 'public.financeiro_titulos'::regclass AND c.conrelid <> 'public.financeiro_titulos'::regclass
  LOOP
    EXECUTE format('DELETE FROM %s WHERE %I IN (SELECT id FROM tmp_expurgo)', r.tabela, r.coluna);
  END LOOP;
  IF to_regclass('public.financeiro_titulos_itens') IS NOT NULL THEN
    DELETE FROM public.financeiro_titulos_itens WHERE titulo_id IN (SELECT id FROM tmp_expurgo);
  END IF;
  IF to_regclass('public.cobranca_envios') IS NOT NULL THEN
    DELETE FROM public.cobranca_envios WHERE titulo_id IN (SELECT id FROM tmp_expurgo);
  END IF;
  -- Auto-referências (títulos filhos de títulos apagados) perdem o vínculo em vez de bloquear.
  FOR r IN SELECT a.attname AS coluna FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.confrelid = 'public.financeiro_titulos'::regclass AND c.conrelid = 'public.financeiro_titulos'::regclass
  LOOP
    EXECUTE format('UPDATE public.financeiro_titulos SET %I = NULL WHERE %I IN (SELECT id FROM tmp_expurgo)', r.coluna, r.coluna);
  END LOOP;
END $$;
DELETE FROM public.financeiro_titulos WHERE id IN (SELECT id FROM tmp_expurgo);
COMMIT;

-- PARTE 2 — Trava: cada parcela importada tem uma chave única por empresa; reimportar nunca duplica.
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS chave_importacao text;
CREATE UNIQUE INDEX IF NOT EXISTS financeiro_titulos_chave_importacao_uk
  ON public.financeiro_titulos (empresa_id, chave_importacao);
-- Créditos/estornos da fatura entram como valor negativo: remove trava "valor > 0" se existir.
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.financeiro_titulos'::regclass AND contype = 'c'
    AND pg_get_constraintdef(oid) ~* 'valor\s*\)?\s*>\s*\(?\s*0' LOOP
    EXECUTE format('ALTER TABLE public.financeiro_titulos DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;
ANALYZE public.financeiro_titulos;
NOTIFY pgrst, 'reload schema';
