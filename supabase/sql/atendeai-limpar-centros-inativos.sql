-- ============================================================================
-- ATENDE.AI - EXCLUSÃO DEFINITIVA DOS CENTROS DE CUSTO INATIVOS
-- Roda por empresa (empresa_id). Lançamentos já foram remapeados pelo script
-- anterior; aqui qualquer referência residual é zerada antes do DELETE.
-- ============================================================================
BEGIN;

DO $$
DECLARE
  r_emp record;
  col record;
  v_qtd int;
BEGIN
  FOR r_emp IN SELECT id FROM public.empresas LOOP

    -- 1) Referências residuais em qualquer tabela com centro_custo_id
    FOR col IN SELECT table_name FROM information_schema.columns
               WHERE table_schema = 'public' AND column_name = 'centro_custo_id'
                 AND table_name <> 'centro_custo' LOOP
      EXECUTE format(
        'UPDATE public.%I SET centro_custo_id = NULL
          WHERE centro_custo_id IN (SELECT id FROM public.centro_custo
                                     WHERE empresa_id = $1 AND status = false)',
        col.table_name) USING r_emp.id;
    END LOOP;

    -- 2) Hierarquia: ninguém pode apontar para um pai inativo
    UPDATE public.centro_custo SET centro_custo_pai_id = NULL
     WHERE empresa_id = r_emp.id
       AND centro_custo_pai_id IN (SELECT id FROM public.centro_custo
                                    WHERE empresa_id = r_emp.id AND status = false);

    -- 3) Exclusão definitiva
    DELETE FROM public.centro_custo WHERE empresa_id = r_emp.id AND status = false;
    GET DIAGNOSTICS v_qtd = ROW_COUNT;
    RAISE NOTICE 'Empresa %: % centros inativos excluídos', r_emp.id, v_qtd;
  END LOOP;
END $$;

COMMIT;

-- Conferência (deve retornar 0):
-- SELECT count(*) FROM public.centro_custo WHERE status = false;
