-- Execute no SQL Editor do seu banco para habilitar cores por etapa.
-- Não altera permissões, dados existentes nem regras de movimentação.
BEGIN;
ALTER TABLE public.kanban_etapas ADD COLUMN IF NOT EXISTS cor text DEFAULT 'padrao';
COMMENT ON COLUMN public.kanban_etapas.cor IS 'Cor semântica da etapa: padrao, azul, ciano, verde, amarelo, vermelho, violeta ou rosa.';
NOTIFY pgrst, 'reload schema';
COMMIT;
