-- Atende.ai — Situação da Oferta passa a seguir as etapas do Kanban vinculado.
-- Remove a trava que aceitava só 'Em andamento', 'Aprovado' e 'Reprovado'.
DO $$
DECLARE c text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.orcamentos'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%situacao%'
  LOOP
    EXECUTE format('ALTER TABLE public.orcamentos DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
