-- ConectCon HUB — Remoção do cadastro antigo de planos e assinaturas
-- Rode inteiro no SQL Editor. Pode rodar mais de uma vez.
--
-- O que apaga (definitivo):
--   * planos_base, modulos_adicionais, modulos_funcoes;
--   * empresas_assinaturas e empresas_assinaturas_modulos;
--   * as funções de menu /admin/planos, /admin/modulos e /admin/clientes (e as permissões delas);
--   * faturas (cobrança das assinaturas antigas) somente se estiver vazia.
-- O que preserva:
--   * Produtos e Serviços e as funções de cada serviço recorrente (itens_funcoes);
--   * todas as outras funções, perfis e permissões;
--   * a IA: ia_autorizar deixa de consultar o plano antigo e continua liberando
--     a chave própria da empresa ou a IA da plataforma.
-- O resultado final lista o que foi feito e o que ainda merece revisão.

BEGIN;
SET LOCAL lock_timeout = '8s';

DROP TABLE IF EXISTS pg_temp._legado_resumo;
CREATE TEMP TABLE _legado_resumo (ordem serial, item text, resultado text);

-- 1) IA: a cota vinha do plano antigo. Sem ele, vale a chave própria ou a IA da plataforma.
DO $$
BEGIN
  IF to_regprocedure('public.ia_autorizar(text)') IS NULL
     OR to_regclass('public.empresas_ia_config') IS NULL OR to_regclass('public.ia_uso') IS NULL THEN
    INSERT INTO _legado_resumo (item, resultado) VALUES ('IA', 'rotina ia_autorizar não instalada: nada a ajustar');
    RETURN;
  END IF;
  EXECUTE $f$
    CREATE OR REPLACE FUNCTION public.ia_autorizar(_recurso text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $body$
    DECLARE
      eid text := public.app_usuario_empresa_id()::text;
      cfg public.empresas_ia_config;
      usado integer;
    BEGIN
      IF eid IS NULL THEN RETURN jsonb_build_object('permitido', false, 'motivo', 'sem_empresa'); END IF;
      SELECT * INTO cfg FROM public.empresas_ia_config WHERE empresa_id = eid;

      IF cfg.modo = 'propria' AND coalesce(cfg.chave, '') <> '' THEN
        INSERT INTO public.ia_uso (empresa_id, recurso, origem) VALUES (eid, _recurso, 'propria');
        RETURN jsonb_build_object('permitido', true, 'origem', 'propria',
          'provedor', cfg.provedor, 'modelo', cfg.modelo, 'chave', cfg.chave);
      END IF;

      SELECT count(*) INTO usado FROM public.ia_uso
       WHERE empresa_id = eid AND origem = 'plataforma' AND criado_em >= date_trunc('month', now());
      INSERT INTO public.ia_uso (empresa_id, recurso, origem) VALUES (eid, _recurso, 'plataforma');
      RETURN jsonb_build_object('permitido', true, 'origem', 'plataforma', 'cota', NULL, 'usado', usado + 1);
    END $body$;
  $f$;
  REVOKE ALL ON FUNCTION public.ia_autorizar(text) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.ia_autorizar(text) TO authenticated;
  INSERT INTO _legado_resumo (item, resultado) VALUES ('IA', 'ia_autorizar atualizada: não consulta mais o plano antigo');
END $$;

-- 2) Faturas das assinaturas antigas: apaga se vazia; se tiver registros, mantém e só desliga a ligação.
DO $$
DECLARE n bigint;
BEGIN
  IF to_regclass('public.faturas') IS NULL THEN RETURN; END IF;
  DROP TRIGGER IF EXISTS trg_herdar_empresa ON public.faturas;
  EXECUTE 'SELECT count(*) FROM public.faturas' INTO n;
  IF n = 0 THEN
    DROP TABLE public.faturas CASCADE;
    INSERT INTO _legado_resumo (item, resultado) VALUES ('faturas', 'estava vazia: apagada');
  ELSE
    INSERT INTO _legado_resumo (item, resultado)
    VALUES ('faturas', format('mantida com %s registro(s); só perdeu a ligação com a assinatura', n));
  END IF;
END $$;

-- 3) Funções de menu das telas removidas (e as permissões que apontam para elas).
DO $$
DECLARE
  v_ids uuid[];
  r record;
BEGIN
  IF to_regclass('public.funcoes') IS NULL THEN RETURN; END IF;
  SELECT array_agg(f.id) INTO v_ids FROM public.funcoes f
   WHERE to_jsonb(f) ->> 'path' IN ('/admin/planos', '/admin/modulos', '/admin/clientes');
  IF v_ids IS NULL THEN
    INSERT INTO _legado_resumo (item, resultado) VALUES ('funções de menu', 'já não existiam');
    RETURN;
  END IF;
  BEGIN
    FOR r IN
      SELECT c.conrelid::regclass AS tabela, a.attname AS coluna, (c.conrelid = c.confrelid) AS propria
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
       WHERE c.contype = 'f' AND c.confrelid = 'public.funcoes'::regclass AND array_length(c.conkey, 1) = 1
    LOOP
      IF r.propria THEN
        -- Tela filha que não está sendo removida vira item de primeiro nível, em vez de sumir.
        EXECUTE format('UPDATE %s SET %I = NULL WHERE %I = ANY ($1) AND NOT (id = ANY ($1))', r.tabela, r.coluna, r.coluna) USING v_ids;
      ELSE
        EXECUTE format('DELETE FROM %s WHERE %I = ANY ($1)', r.tabela, r.coluna) USING v_ids;
      END IF;
    END LOOP;
    DELETE FROM public.funcoes WHERE id = ANY (v_ids);
    INSERT INTO _legado_resumo (item, resultado)
    VALUES ('funções de menu', format('%s função(ões) apagada(s) com as permissões', array_length(v_ids, 1)));
  EXCEPTION WHEN foreign_key_violation OR not_null_violation THEN
    -- Algum cadastro ainda depende delas: ficam desativadas, fora do menu.
    UPDATE public.funcoes SET status = false WHERE id = ANY (v_ids);
    INSERT INTO _legado_resumo (item, resultado)
    VALUES ('funções de menu', 'não puderam ser apagadas (' || SQLERRM || '): ficaram desativadas');
  END;
END $$;

-- 4) Tabelas do cadastro antigo e as rotinas de listagem delas.
DO $$
DECLARE
  t text; n bigint; r record;
BEGIN
  FOREACH t IN ARRAY ARRAY['empresas_assinaturas_modulos', 'empresas_assinaturas', 'modulos_funcoes', 'modulos_adicionais', 'planos_base'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      INSERT INTO _legado_resumo (item, resultado) VALUES (t, 'já não existia');
    ELSE
      EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
      EXECUTE format('DROP TABLE public.%I CASCADE', t);
      INSERT INTO _legado_resumo (item, resultado) VALUES (t, format('apagada (%s registro(s))', n));
    END IF;
    FOR r IN SELECT p.oid::regprocedure AS rotina FROM pg_proc p
              WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'fn_lista_' || t LOOP
      EXECUTE format('DROP FUNCTION %s', r.rotina);
    END LOOP;
  END LOOP;
END $$;

-- 5) Conferência: rotinas do banco que ainda citam as tabelas apagadas (o esperado é nenhuma).
INSERT INTO _legado_resumo (item, resultado)
SELECT 'revisar rotina', p.oid::regprocedure::text || ' ainda cita o cadastro antigo'
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.prokind = 'f'
   AND p.proname <> 'herdar_empresa_pai' -- só lia a assinatura pelo gatilho de faturas, desligado acima
   AND p.prosrc ~* '(planos_base|modulos_adicionais|modulos_funcoes|empresas_assinaturas)';

COMMIT;

NOTIFY pgrst, 'reload schema';

SELECT item, resultado FROM _legado_resumo ORDER BY ordem;
