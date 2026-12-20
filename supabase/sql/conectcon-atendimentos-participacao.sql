-- Atendimentos: libera o registro de participantes e etiquetas dentro da regra do perfil gestor.
-- Rode inteiro APÓS conectcon-perfil-gestor-atendimentos.sql. Reaplicável; não altera dados.
--
-- Por quê: aquele script ligou a proteção por linha nas tabelas filhas e criou apenas a regra
-- que RESTRINGE. Onde não havia uma regra que PERMITE, o banco passou a recusar toda gravação
-- ("Não foi possível preservar sua participação") e a devolver listas vazias.
BEGIN;

DO $$ BEGIN
  IF to_regprocedure('public.app_atendimento_visivel(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Rode primeiro conectcon-perfil-gestor-atendimentos.sql';
  END IF;
END $$;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['atendimentos_participantes','atendimentos_etiqueta'] LOOP
    IF to_regclass('public.'||t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS atendimento_pai_acesso ON public.%I', t);
    -- Só cria a permissão base quando a tabela não tem nenhuma: regras já existentes são preservadas.
    IF NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=t AND p.permissive='PERMISSIVE') THEN
      EXECUTE format('CREATE POLICY atendimento_pai_acesso ON public.%I FOR ALL TO authenticated USING (public.app_atendimento_visivel(atendimento_id)) WITH CHECK (public.app_atendimento_visivel(atendimento_id))', t);
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst,'reload schema';
COMMIT;

-- Conferência: cada tabela deve ter ao menos uma linha PERMISSIVE e a RESTRICTIVE do perfil gestor.
SELECT tablename AS tabela, policyname AS regra, permissive AS tipo, cmd AS operacao
FROM pg_policies
WHERE schemaname='public' AND tablename IN ('atendimentos_participantes','atendimentos_etiqueta')
ORDER BY 1, 3, 2;
