-- AtendeAI · Condomínios · Manutenções — correção de RLS (reaplicável)
-- Corrige: new row violates row-level security policy "isolamento_empresa" for table "manutencao_modelos"
-- O guardião restritivo isolamento_empresa só aceitava empresa_id = empresa do usuário.
-- Registros do condomínio gravam empresa_id = condominio_id; passam a ser aceitos quando
-- o condomínio é visível ao usuário (mesma regra da política permissiva <tabela>_cond).
-- O isolamento das manutenções do ERP (condominio_id nulo) continua idêntico.
BEGIN;
DO $$
DECLARE t text; erp_ler text; erp text; cond text;
BEGIN
  erp := 'public.app_is_master() OR empresa_id IS NULL OR empresa_id::text = public.app_usuario_empresa_id()::text';
  erp_ler := erp || CASE WHEN to_regprocedure('public.app_empresas_leitura()') IS NOT NULL
    THEN ' OR empresa_id::uuid = ANY(public.app_empresas_leitura())' ELSE '' END;
  cond := '(condominio_id IS NOT NULL AND empresa_id::text = condominio_id::text AND condominio_id IN (SELECT public.cond_empresas_visiveis()))';
  FOREACH t IN ARRAY ARRAY['manutencao_ativos','manutencao_planos','manutencao_os','manutencao_modelos'] LOOP
    IF to_regclass('public.'||t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('DROP POLICY IF EXISTS isolamento_empresa ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS isolamento_empresa_sel ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS isolamento_empresa_ins ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS isolamento_empresa_upd ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS isolamento_empresa_del ON public.%I', t);
    EXECUTE format('CREATE POLICY isolamento_empresa_sel ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (%s OR %s)', t, erp_ler, cond);
    EXECUTE format('CREATE POLICY isolamento_empresa_ins ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (%s OR %s)', t, erp, cond);
    EXECUTE format('CREATE POLICY isolamento_empresa_upd ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (%s OR %s) WITH CHECK (%s OR %s)', t, erp, cond, erp, cond);
    EXECUTE format('CREATE POLICY isolamento_empresa_del ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (%s OR %s)', t, erp, cond);
  END LOOP;
END $$;
COMMIT;
NOTIFY pgrst, 'reload schema';
