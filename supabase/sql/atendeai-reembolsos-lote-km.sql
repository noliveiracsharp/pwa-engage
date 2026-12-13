-- Reembolsos: lançamento de várias despesas de uma vez e quilometragem.
-- Idempotente. Rode no SQL Editor. Despesas antigas e o Agente do WhatsApp seguem iguais.

-- 1) Valor padrão do km rodado nas Configurações de reembolso da empresa.
ALTER TABLE public.despesas_politica
  ADD COLUMN IF NOT EXISTS valor_km numeric(10,2) NOT NULL DEFAULT 0;

-- 2) Nova categoria "km" (Quilometragem): se existir trava de categorias, recria incluindo km.
DO $$
DECLARE r record; achou boolean := false;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.despesas_lancamentos'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%categoria%'
  LOOP
    EXECUTE format('ALTER TABLE public.despesas_lancamentos DROP CONSTRAINT %I', r.conname);
    achou := true;
  END LOOP;
  IF achou THEN
    ALTER TABLE public.despesas_lancamentos ADD CONSTRAINT despesas_lancamentos_categoria_chk
      CHECK (categoria IN ('alimentacao','combustivel','pedagio','estacionamento','hospedagem','transporte','material','outros','km'));
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
