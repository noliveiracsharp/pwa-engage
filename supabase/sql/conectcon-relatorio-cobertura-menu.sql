-- Aba "Cobertura da Recorrência" em Relatórios.
-- Copia a função do Cockpit de KPIs (mesmo pai, ícone e colunas) e as permissões dos perfis que já leem o Cockpit.
-- Idempotente: pode rodar mais de uma vez.
DO $$
DECLARE k public.funcoes; novo uuid := gen_random_uuid(); j jsonb; col text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/relatorios/cobertura') THEN RETURN; END IF;
  SELECT * INTO k FROM public.funcoes WHERE path = '/relatorios/kpis' LIMIT 1;
  IF k.id IS NULL THEN RAISE EXCEPTION 'Função /relatorios/kpis não encontrada'; END IF;
  j := to_jsonb(k) || jsonb_build_object('id', novo, 'path', '/relatorios/cobertura');
  IF j ? 'descricao' THEN j := j || jsonb_build_object('descricao', 'Cobertura da Recorrência'); END IF;
  IF j ? 'nome' THEN j := j || jsonb_build_object('nome', 'Cobertura da Recorrência'); END IF;
  IF j ? 'ordem' THEN j := j || jsonb_build_object('ordem', coalesce((j->>'ordem')::int, 0) + 1); END IF;
  IF j ? 'created_at' THEN j := j - 'created_at'; END IF;
  INSERT INTO public.funcoes SELECT * FROM jsonb_populate_record(NULL::public.funcoes, j);

  -- Permissões: mesmos perfis do Cockpit de KPIs.
  IF to_regclass('public.menu') IS NOT NULL THEN
    SELECT CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='menu' AND column_name='funcoes_id')
      THEN 'funcoes_id' ELSE 'funcao_id' END INTO col;
    EXECUTE format($q$
      INSERT INTO public.menu SELECT (jsonb_populate_record(NULL::public.menu,
        to_jsonb(m) - 'created_at' || jsonb_build_object('id', gen_random_uuid(), %L, $1::uuid)
      )).*
      FROM public.menu m WHERE m.%I = $2
    $q$, col, col) USING novo, k.id;
  END IF;
END $$;
NOTIFY pgrst, 'reload schema';
