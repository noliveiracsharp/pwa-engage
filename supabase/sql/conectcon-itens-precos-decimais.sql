-- Produtos e Serviços: permitir preços unitários com quatro casas decimais.
-- Executar completo no SQL Editor do banco próprio, antes de publicar a aplicação.
-- numeric sem escala preserva os valores existentes e sua faixa, sem arredondá-los.
-- Não altera totais financeiros, permissões, ofertas existentes nem recalcula preços.
BEGIN;
DO $$
DECLARE coluna text;
BEGIN
  FOREACH coluna IN ARRAY ARRAY['preco_custo', 'preco_venda'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.itens'::regclass AND attname = coluna AND NOT attisdropped
    ) THEN
      RAISE EXCEPTION 'Coluna itens.% não encontrada. Nenhuma alteração foi aplicada.', coluna;
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.itens'::regclass AND attname = coluna
        AND (atttypid <> 'numeric'::regtype OR atttypmod <> -1)
    ) THEN
      EXECUTE format('ALTER TABLE public.itens ALTER COLUMN %I TYPE numeric USING %I::numeric', coluna, coluna);
    END IF;
  END LOOP;
END $$;
COMMIT;