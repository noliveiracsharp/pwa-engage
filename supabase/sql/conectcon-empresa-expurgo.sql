-- ============================================================================
-- ConectCon HUB — Expurgo de empresa (somente perfil Master)
--
--   fn_empresa_expurgo_diagnostico(empresa)        -> o que existe ligado à empresa
--   fn_empresa_situacao(empresa, ativa)            -> inativar / reativar (bloqueia logins)
--   fn_empresa_expurgar(empresa, modo, nome, ...)  -> 'operacional' (mantém o cadastro como
--        cliente e o faturamento de outras empresas) ou 'total' (apaga tudo)
--
-- Tudo roda em uma única transação: qualquer erro desfaz o expurgo inteiro.
-- As tabelas são descobertas pelo catálogo do banco (colunas empresa_id / condominio_id
-- e chaves estrangeiras), então módulos novos entram no expurgo sem alterar este script.
-- Pode ser reaplicado.
-- ============================================================================
BEGIN;

-- Histórico do que foi expurgado (não guarda os dados, só o resumo).
CREATE TABLE IF NOT EXISTS public.empresas_expurgos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  alvo_id uuid NOT NULL,
  alvo_nome text,
  alvo_documento text,
  modo text NOT NULL CHECK (modo IN ('operacional', 'total')),
  executado_por uuid,
  executado_por_nome text,
  resumo jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.empresas_expurgos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.empresas_expurgos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.empresas_expurgos TO authenticated;
GRANT ALL ON public.empresas_expurgos TO service_role;

-- Master = perfil de ordem 0. No SQL Editor (sem usuário logado) vale o dono do banco.
CREATE OR REPLACE FUNCTION public._exp_autorizado() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN session_user IN ('postgres', 'supabase_admin')
    ELSE EXISTS (
      SELECT 1 FROM public.usuarios u JOIN public.perfil p ON p.id = u.perfil_id
      WHERE u.id::text = auth.uid()::text AND p.ordem = 0)
  END
$$;

DROP POLICY IF EXISTS empresas_expurgos_master ON public.empresas_expurgos;
CREATE POLICY empresas_expurgos_master ON public.empresas_expurgos FOR SELECT TO authenticated
  USING (public._exp_autorizado());

-- Tabelas de trabalho da transação.
CREATE OR REPLACE FUNCTION public._exp_preparar(p_empresa uuid) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS _exp_s (id uuid PRIMARY KEY) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _exp_log (tabela text, acao text, qtd bigint) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _exp_trg (tab oid, nome name, estado "char") ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _exp_u (id uuid PRIMARY KEY) ON COMMIT DROP;
  TRUNCATE _exp_s, _exp_log, _exp_trg, _exp_u;
  -- A empresa e os cadastros (clientes, fornecedores, condomínios) que ela mesma criou.
  INSERT INTO _exp_s
  SELECT p_empresa
  UNION
  SELECT e.id FROM public.empresas e WHERE e.empresa_pai_id = p_empresa AND COALESCE(e.is_tenant, false) = false;
  INSERT INTO _exp_u
  SELECT u.id FROM public.usuarios u WHERE u.empresa_id::text IN (SELECT id::text FROM _exp_s);
END $$;

-- Colunas que ligam uma tabela a uma empresa: 'dono' (o registro é da empresa) ou
-- 'vinculo' (o registro é de outra empresa e apenas cita esta, ex.: cliente de um título).
CREATE OR REPLACE FUNCTION public._exp_colunas()
RETURNS TABLE (tab regclass, tabela text, coluna name, papel text, obrig boolean)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT c.oid::regclass, c.relname::text, a.attname,
         CASE WHEN a.attname IN ('empresa_id', 'condominio_id') THEN 'dono' ELSE 'vinculo' END,
         a.attnotnull
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition
    AND c.relname <> 'empresas_expurgos'
    AND a.atttypid IN ('uuid'::regtype, 'text'::regtype, 'varchar'::regtype)
    AND (
      a.attname IN ('empresa_id', 'condominio_id')
      OR (a.atttypid = 'uuid'::regtype AND (
            a.attname ~ '^(parceiro|cliente|fornecedor|administradora|facilities|faturar_para|empresa|condominio|tomador|prestador)(_[a-z0-9]+)*_id$'
            OR a.attname = 'entidade_id'
            OR EXISTS (SELECT 1 FROM pg_constraint k
                       WHERE k.contype = 'f' AND k.conrelid = c.oid
                         AND k.confrelid = 'public.empresas'::regclass AND k.conkey = ARRAY[a.attnum])))
    )
$$;

-- Filtros por dono: 'nosso' (pertence ao conjunto expurgado), 'fora' (não pertence),
-- 'alheio' (pertence comprovadamente a outra empresa).
CREATE OR REPLACE FUNCTION public._exp_filtro(p_tab regclass, p_tipo text) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE v_in text; v_nn text;
BEGIN
  SELECT string_agg(format(CASE WHEN a.atttypid = 'uuid'::regtype
                                THEN '%I IN (SELECT id FROM _exp_s)'
                                ELSE '%I IN (SELECT id::text FROM _exp_s)' END, a.attname), ' OR '),
         string_agg(format('%I IS NOT NULL', a.attname), ' OR ')
    INTO v_in, v_nn
  FROM pg_attribute a
  WHERE a.attrelid = p_tab AND a.attnum > 0 AND NOT a.attisdropped
    AND a.attname IN ('empresa_id', 'condominio_id')
    AND a.atttypid IN ('uuid'::regtype, 'text'::regtype, 'varchar'::regtype);
  IF v_in IS NULL THEN RETURN CASE WHEN p_tipo = 'fora' THEN 'true' END; END IF;
  RETURN CASE p_tipo
    WHEN 'nosso' THEN '(' || v_in || ')'
    WHEN 'fora' THEN 'NOT COALESCE((' || v_in || '), false)'
    ELSE '(NOT COALESCE((' || v_in || '), false) AND (' || v_nn || '))'
  END;
END $$;

-- Desliga gatilhos de usuário da tabela durante o expurgo (travas de exclusão, auditoria,
-- avisos). As chaves estrangeiras continuam valendo. Religados em _exp_religar().
CREATE OR REPLACE FUNCTION public._exp_gatilhos(p_tab regclass) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE t record;
BEGIN
  IF EXISTS (SELECT 1 FROM _exp_trg WHERE tab = p_tab::oid) THEN RETURN; END IF;
  INSERT INTO _exp_trg VALUES (p_tab::oid, NULL, NULL);
  FOR t IN SELECT tgname, tgenabled FROM pg_trigger
           WHERE tgrelid = p_tab AND NOT tgisinternal AND tgenabled <> 'D' LOOP
    EXECUTE format('ALTER TABLE %s DISABLE TRIGGER %I', p_tab, t.tgname);
    INSERT INTO _exp_trg VALUES (p_tab::oid, t.tgname, t.tgenabled);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public._exp_religar() RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tab::regclass AS tab, nome, estado FROM _exp_trg WHERE nome IS NOT NULL LOOP
    EXECUTE format('ALTER TABLE %s ENABLE %s TRIGGER %I', t.tab,
                   CASE t.estado WHEN 'A' THEN 'ALWAYS' WHEN 'R' THEN 'REPLICA' ELSE '' END, t.nome);
  END LOOP;
  DELETE FROM _exp_trg;
END $$;

CREATE OR REPLACE FUNCTION public._exp_anotar(p_tab regclass, p_acao text, p_qtd bigint) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF p_qtd > 0 THEN INSERT INTO _exp_log VALUES (p_tab::text, p_acao, p_qtd); END IF;
END $$;

-- Apaga as linhas de uma tabela e, antes, tudo o que depende delas.
--   p_alheio = true: as linhas são de outra empresa e foram escolhidas para sair (expurgo total).
--   p_forcar = true: apaga também registros obrigatórios de outras empresas que dependem destes.
CREATE OR REPLACE FUNCTION public._exp_apagar(
  p_tab regclass, p_filtro text, p_alheio boolean, p_forcar boolean, p_nivel int, p_caminho oid[]
) RETURNS bigint
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE k record; v_tem boolean; v_sub text; v_alheio text; v_n bigint; v_dono text; v_nome text;
BEGIN
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %s)', p_tab, p_filtro) INTO v_tem;
  IF NOT v_tem THEN RETURN 0; END IF;
  IF p_nivel > 12 THEN
    RAISE EXCEPTION 'Expurgo interrompido: dependências profundas demais a partir de %.', p_tab;
  END IF;

  FOR k IN
    SELECT c.conrelid::regclass AS filho, c.conrelid AS filho_oid, c.confdeltype AS acao,
      (SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY x.ord)
         FROM unnest(c.conkey) WITH ORDINALITY x(num, ord)
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = x.num) AS fcols,
      (SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY x.ord)
         FROM unnest(c.confkey) WITH ORDINALITY x(num, ord)
         JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = x.num) AS pcols,
      (SELECT string_agg(quote_ident(a.attname) || ' = NULL', ', ')
         FROM unnest(c.conkey) x(num)
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = x.num) AS anular,
      (SELECT bool_or(a.attnotnull)
         FROM unnest(c.conkey) x(num)
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = x.num) AS obrig
    FROM pg_constraint c
    WHERE c.contype = 'f' AND c.confrelid = p_tab AND c.conparentid = 0
    ORDER BY c.conrelid::regclass::text, c.conname
  LOOP
    v_sub := format('(%s) IN (SELECT %s FROM %s WHERE %s)', k.fcols, k.pcols, p_tab, p_filtro);

    -- A própria tabela (ex.: conta-pai, matriz): solta quem fica e aponta para quem sai.
    IF k.filho_oid = p_tab::oid THEN
      IF NOT k.obrig THEN
        PERFORM public._exp_gatilhos(k.filho);
        EXECUTE format('UPDATE %s SET %s WHERE %s AND NOT COALESCE((%s), false)', k.filho, k.anular, v_sub, p_filtro);
        GET DIAGNOSTICS v_n = ROW_COUNT;
        PERFORM public._exp_anotar(k.filho, 'desvinculado', v_n);
      END IF;
      CONTINUE;
    END IF;
    IF k.filho_oid = ANY (p_caminho) THEN CONTINUE; END IF;

    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %s)', k.filho, v_sub) INTO v_tem;
    IF NOT v_tem THEN CONTINUE; END IF;

    -- O banco já solta sozinho (ON DELETE SET NULL / DEFAULT): só evita os gatilhos.
    IF k.acao IN ('n', 'd') THEN
      PERFORM public._exp_gatilhos(k.filho);
      CONTINUE;
    END IF;

    -- Outra empresa nunca é apagada por depender desta; e "quem criou/alterou" é só referência.
    IF k.filho_oid = 'public.empresas'::regclass
       OR (NOT k.obrig AND p_tab::oid IN ('public.usuarios'::regclass, 'public.perfil'::regclass)) THEN
      IF k.obrig THEN
        RAISE EXCEPTION USING ERRCODE = 'EX002',
          MESSAGE = format('Expurgo interrompido: outras empresas dependem de dados desta (%s) e não podem ser desvinculadas automaticamente.', p_tab);
      END IF;
      PERFORM public._exp_gatilhos(k.filho);
      EXECUTE format('UPDATE %s SET %s WHERE %s', k.filho, k.anular, v_sub);
      GET DIAGNOSTICS v_n = ROW_COUNT;
      PERFORM public._exp_anotar(k.filho, 'desvinculado', v_n);
      CONTINUE;
    END IF;

    -- Registros de outra empresa que apontam para dados desta.
    v_alheio := public._exp_filtro(k.filho, 'alheio');
    IF NOT p_alheio AND v_alheio IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM %s WHERE %s AND %s', k.filho, v_sub, v_alheio) INTO v_n;
      IF v_n > 0 THEN
        IF NOT k.obrig THEN
          PERFORM public._exp_gatilhos(k.filho);
          EXECUTE format('UPDATE %s SET %s WHERE %s AND %s', k.filho, k.anular, v_sub, v_alheio);
          PERFORM public._exp_anotar(k.filho, 'desvinculado', v_n);
        ELSIF NOT p_forcar THEN
          EXECUTE format('SELECT COALESCE(to_jsonb(t)->>''empresa_id'', to_jsonb(t)->>''condominio_id'') FROM %s t WHERE %s AND %s LIMIT 1',
                         k.filho, v_sub, v_alheio) INTO v_dono;
          SELECT e.nome INTO v_nome FROM public.empresas e WHERE e.id::text = v_dono;
          RAISE EXCEPTION USING ERRCODE = 'EX001',
            MESSAGE = format('%s registro(s) de "%s" pertencem a outra empresa (%s) e dependem de dados desta.',
                             v_n, k.filho, COALESCE(v_nome, 'não identificada'));
        END IF;
      END IF;
    END IF;

    PERFORM public._exp_apagar(k.filho, v_sub, p_alheio, p_forcar, p_nivel + 1, p_caminho || p_tab::oid);
  END LOOP;

  PERFORM public._exp_gatilhos(p_tab);
  EXECUTE format('DELETE FROM %s WHERE %s', p_tab, p_filtro);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM public._exp_anotar(p_tab, 'apagado', v_n);
  RETURN v_n;
END $$;

-- Motivos que impedem inativar/expurgar.
CREATE OR REPLACE FUNCTION public._exp_bloqueios(p_empresa uuid) RETURNS text[]
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE v text[] := '{}'; v_n int;
BEGIN
  IF EXISTS (SELECT 1 FROM public.usuarios u
             WHERE u.id::text = auth.uid()::text
               AND u.empresa_id::text IN (SELECT p_empresa::text UNION
                     SELECT e.id::text FROM public.empresas e WHERE e.empresa_pai_id = p_empresa AND COALESCE(e.is_tenant, false) = false)) THEN
    v := v || 'É a empresa do seu próprio usuário.'::text;
  END IF;
  IF EXISTS (SELECT 1 FROM public.usuarios u JOIN public.perfil p ON p.id = u.perfil_id
             WHERE p.ordem = 0
               AND u.empresa_id::text IN (SELECT p_empresa::text UNION
                     SELECT e.id::text FROM public.empresas e WHERE e.empresa_pai_id = p_empresa AND COALESCE(e.is_tenant, false) = false)) THEN
    v := v || 'Possui usuário com perfil Master; troque o perfil ou a empresa desse usuário antes.'::text;
  END IF;
  SELECT count(*) INTO v_n FROM public.empresas e WHERE e.empresa_pai_id = p_empresa AND e.is_tenant = true;
  IF v_n > 0 THEN
    v := v || format('Possui %s empresa(s) operadora(s) vinculada(s) como filial; desvincule ou expurgue cada uma antes.', v_n);
  END IF;
  RETURN v;
END $$;

-- Em expurgo total: o que fazer com o registro de outra empresa que cita esta.
CREATE OR REPLACE FUNCTION public._exp_acao_vinculo(p_tabela text, p_obrig boolean) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_obrig
      OR p_tabela ~ '^(financeiro|notas_fiscais|fiscal|orcamento|oferta|cobranca|contrato|clientes_|crm_|comiss|despesas|cotac|compra|pedido|rescis)'
    THEN 'apagar' ELSE 'desvincular' END
$$;

-- ---------------------------------------------------------------------------
-- Diagnóstico
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_empresa_expurgo_diagnostico(p_empresa uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  e record; r record; v_n bigint; v_f text; v_valor text; v_dono text;
  v_op jsonb := '[]'::jsonb; v_vi jsonb := '[]'::jsonb; v_linhas jsonb; v_logins bigint := 0;
BEGIN
  IF NOT public._exp_autorizado() THEN
    RAISE EXCEPTION 'Somente o perfil Master pode consultar o expurgo de empresas.' USING ERRCODE = '42501';
  END IF;
  SELECT id, nome, cnpj_cpf, COALESCE(is_tenant, false) AS is_tenant, COALESCE(status, true) AS status
    INTO e FROM public.empresas WHERE id = p_empresa;
  IF NOT FOUND THEN RAISE EXCEPTION 'Empresa não encontrada.'; END IF;
  PERFORM public._exp_preparar(p_empresa);

  -- Bloco 1: o que a empresa (e os cadastros que ela criou) tem no sistema.
  FOR r IN SELECT DISTINCT c.tab, c.tabela FROM public._exp_colunas() c
           WHERE c.papel = 'dono' AND c.tab <> 'public.empresas'::regclass ORDER BY c.tabela LOOP
    EXECUTE format('SELECT count(*) FROM %s WHERE %s', r.tab, public._exp_filtro(r.tab, 'nosso')) INTO v_n;
    IF v_n > 0 THEN v_op := v_op || jsonb_build_object('tabela', r.tabela, 'qtd', v_n); END IF;
  END LOOP;

  -- Bloco 2: registros de outras empresas que citam esta (faturamento, ofertas, cadastros).
  FOR r IN SELECT c.tab, c.tabela, c.coluna, c.obrig FROM public._exp_colunas() c
           WHERE c.papel = 'vinculo' ORDER BY c.tabela, c.coluna LOOP
    IF r.tab = 'public.empresas'::regclass THEN
      EXECUTE format('SELECT count(*) FROM public.empresas WHERE %I = %L::uuid AND id NOT IN (SELECT id FROM _exp_s)', r.coluna, p_empresa) INTO v_n;
      IF v_n > 0 THEN
        v_vi := v_vi || jsonb_build_object('tabela', r.tabela, 'coluna', r.coluna, 'empresa_id', NULL, 'empresa', NULL,
                                           'qtd', v_n, 'valor', NULL, 'acao', 'desvincular');
      END IF;
      CONTINUE;
    END IF;
    v_f := format('%I = %L::uuid AND %s', r.coluna, p_empresa, public._exp_filtro(r.tab, 'fora'));
    SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = r.tab AND a.attname = 'valor'
                               AND NOT a.attisdropped AND a.atttypid IN ('numeric'::regtype, 'float8'::regtype, 'int4'::regtype))
                THEN 'sum(t.valor)::numeric' ELSE 'NULL::numeric' END INTO v_valor;
    SELECT COALESCE('COALESCE(' || string_agg(format('t.%I::text', a.attname), ', ' ORDER BY a.attname DESC) || ')', 'NULL::text')
      INTO v_dono FROM pg_attribute a
     WHERE a.attrelid = r.tab AND a.attnum > 0 AND NOT a.attisdropped AND a.attname IN ('empresa_id', 'condominio_id');
    EXECUTE format(
      'SELECT jsonb_agg(jsonb_build_object(''tabela'', %L, ''coluna'', %L, ''empresa_id'', x.dono, ''empresa'', e.nome,
                                           ''qtd'', x.qtd, ''valor'', x.valor, ''acao'', %L))
         FROM (SELECT %s AS dono, count(*) AS qtd, %s AS valor FROM %s t WHERE %s GROUP BY 1) x
         LEFT JOIN public.empresas e ON e.id::text = x.dono',
      r.tabela, r.coluna, public._exp_acao_vinculo(r.tabela, r.obrig), v_dono, v_valor, r.tab, v_f) INTO v_linhas;
    IF v_linhas IS NOT NULL THEN v_vi := v_vi || v_linhas; END IF;
  END LOOP;

  IF to_regclass('auth.users') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM auth.users WHERE id IN (SELECT id FROM _exp_u)' INTO v_logins;
  END IF;

  RETURN jsonb_build_object(
    'empresa', jsonb_build_object('id', e.id, 'nome', e.nome, 'documento', e.cnpj_cpf, 'is_tenant', e.is_tenant, 'status', e.status),
    'bloqueios', to_jsonb(public._exp_bloqueios(p_empresa)),
    'cadastros', jsonb_build_object(
      'total', (SELECT count(*) FROM _exp_s WHERE id <> p_empresa),
      'nomes', COALESCE((SELECT jsonb_agg(x.nome) FROM (
                  SELECT e2.nome FROM public.empresas e2 JOIN _exp_s s ON s.id = e2.id
                  WHERE e2.id <> p_empresa ORDER BY e2.nome LIMIT 8) x), '[]'::jsonb)),
    'usuarios', (SELECT count(*) FROM _exp_u),
    'logins', v_logins,
    'operacional', v_op,
    'vinculos', v_vi);
END $$;

-- ---------------------------------------------------------------------------
-- Inativar / reativar (sem apagar nada)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_empresa_situacao(p_empresa uuid, p_ativa boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_nome text; v_logins bigint := 0; v_b text[];
BEGIN
  IF NOT public._exp_autorizado() THEN
    RAISE EXCEPTION 'Somente o perfil Master pode inativar ou reativar empresas por aqui.' USING ERRCODE = '42501';
  END IF;
  SELECT nome INTO v_nome FROM public.empresas WHERE id = p_empresa FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Empresa não encontrada.'; END IF;
  IF NOT p_ativa THEN
    v_b := public._exp_bloqueios(p_empresa);
    IF EXISTS (SELECT 1 FROM unnest(v_b) x WHERE x LIKE 'É a empresa%' OR x LIKE 'Possui usuário com perfil Master%') THEN
      RAISE EXCEPTION '%', v_b[1];
    END IF;
  END IF;
  UPDATE public.empresas SET status = p_ativa WHERE id = p_empresa;
  IF to_regclass('auth.users') IS NOT NULL THEN
    EXECUTE format(
      'UPDATE auth.users SET banned_until = %s WHERE id IN (SELECT u.id FROM public.usuarios u WHERE u.empresa_id::text = %L)',
      CASE WHEN p_ativa THEN 'NULL' ELSE quote_literal('infinity') || '::timestamptz' END, p_empresa::text);
    GET DIAGNOSTICS v_logins = ROW_COUNT;
    IF NOT p_ativa AND to_regclass('auth.sessions') IS NOT NULL THEN
      EXECUTE format('DELETE FROM auth.sessions WHERE user_id IN (SELECT u.id FROM public.usuarios u WHERE u.empresa_id::text = %L)', p_empresa::text);
    END IF;
  END IF;
  RETURN jsonb_build_object('empresa', v_nome, 'ativa', p_ativa, 'logins', v_logins);
END $$;

-- ---------------------------------------------------------------------------
-- Expurgo
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_empresa_expurgar(
  p_empresa uuid, p_modo text, p_confirmacao text, p_forcar boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  e record; r record; v_b text[]; v_n bigint; v_f text; v_logins bigint := 0;
  v_uid uuid := auth.uid(); v_minha uuid; v_meu_nome text; v_resumo jsonb;
BEGIN
  IF NOT public._exp_autorizado() THEN
    RAISE EXCEPTION 'Somente o perfil Master pode expurgar empresas.' USING ERRCODE = '42501';
  END IF;
  IF p_modo NOT IN ('operacional', 'total') THEN RAISE EXCEPTION 'Modo de expurgo inválido.'; END IF;
  SELECT id, nome, cnpj_cpf, empresa_pai_id INTO e FROM public.empresas WHERE id = p_empresa FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Empresa não encontrada.'; END IF;
  IF lower(btrim(COALESCE(p_confirmacao, ''))) <> lower(btrim(COALESCE(e.nome, ''))) OR btrim(COALESCE(e.nome, '')) = '' THEN
    RAISE EXCEPTION 'O nome digitado não confere com o da empresa.';
  END IF;
  v_b := public._exp_bloqueios(p_empresa);
  IF cardinality(v_b) > 0 THEN RAISE EXCEPTION '%', v_b[1]; END IF;

  SELECT u.empresa_id::uuid, u.nome INTO v_minha, v_meu_nome FROM public.usuarios u WHERE u.id::text = v_uid::text;
  PERFORM set_config('lock_timeout', '8s', true);
  PERFORM public._exp_preparar(p_empresa);
  IF EXISTS (SELECT 1 FROM _exp_u WHERE id = v_uid) THEN
    RAISE EXCEPTION 'O seu próprio usuário pertence a esta empresa.';
  END IF;

  -- 1) Expurgo total: registros de outras empresas que citam esta (títulos, notas, ofertas...).
  IF p_modo = 'total' THEN
    FOR r IN SELECT c.tab, c.tabela, c.coluna, c.obrig FROM public._exp_colunas() c
             WHERE c.papel = 'vinculo' ORDER BY c.tabela, c.coluna LOOP
      IF r.tab = 'public.empresas'::regclass THEN
        v_f := format('%I = %L::uuid AND id NOT IN (SELECT id FROM _exp_s)', r.coluna, p_empresa);
        IF r.obrig THEN
          EXECUTE format('SELECT count(*) FROM public.empresas WHERE %s', v_f) INTO v_n;
          IF v_n > 0 THEN
            RAISE EXCEPTION '% cadastro(s) de outras empresas estão ligados a esta e precisam ser ajustados antes.', v_n;
          END IF;
          CONTINUE;
        END IF;
        PERFORM public._exp_gatilhos(r.tab);
        EXECUTE format('UPDATE public.empresas SET %I = NULL WHERE %s', r.coluna, v_f);
        GET DIAGNOSTICS v_n = ROW_COUNT;
        PERFORM public._exp_anotar(r.tab, 'desvinculado', v_n);
        CONTINUE;
      END IF;
      v_f := format('%I = %L::uuid AND %s', r.coluna, p_empresa, public._exp_filtro(r.tab, 'fora'));
      IF public._exp_acao_vinculo(r.tabela, r.obrig) = 'apagar' THEN
        PERFORM public._exp_apagar(r.tab, v_f, true, true, 0, '{}'::oid[]);
      ELSE
        EXECUTE format('SELECT count(*) FROM %s WHERE %s', r.tab, v_f) INTO v_n;
        IF v_n > 0 THEN
          PERFORM public._exp_gatilhos(r.tab);
          EXECUTE format('UPDATE %s SET %I = NULL WHERE %s', r.tab, r.coluna, v_f);
          PERFORM public._exp_anotar(r.tab, 'desvinculado', v_n);
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- 2) Tudo o que é da empresa e dos cadastros que ela criou.
  FOR r IN
    SELECT x.tab FROM (SELECT DISTINCT c.tab, c.tabela FROM public._exp_colunas() c
                       WHERE c.papel = 'dono' AND c.tab <> 'public.empresas'::regclass) x
    ORDER BY CASE x.tabela WHEN 'usuarios' THEN 1 WHEN 'perfil' THEN 2 ELSE 0 END,
             (SELECT count(*) FROM pg_constraint k WHERE k.contype = 'f' AND k.confrelid = x.tab), x.tabela
  LOOP
    PERFORM public._exp_apagar(r.tab, public._exp_filtro(r.tab, 'nosso'), false, p_forcar, 0, '{}'::oid[]);
  END LOOP;
  -- Usuários sem coluna de empresa compatível já saíram acima; garante os restantes.
  PERFORM public._exp_apagar('public.usuarios'::regclass, 'id IN (SELECT id FROM _exp_u)', false, p_forcar, 0, '{}'::oid[]);

  -- 3) Cadastros criados por ela e, no expurgo total, a própria empresa.
  PERFORM public._exp_apagar('public.empresas'::regclass,
    CASE WHEN p_modo = 'total' THEN 'id IN (SELECT id FROM _exp_s)'
         ELSE format('id IN (SELECT id FROM _exp_s) AND id <> %L::uuid', p_empresa) END,
    false, p_forcar, 0, '{}'::oid[]);

  -- 4) Logins.
  IF to_regclass('auth.users') IS NOT NULL THEN
    EXECUTE 'DELETE FROM auth.users WHERE id IN (SELECT id FROM _exp_u)';
    GET DIAGNOSTICS v_logins = ROW_COUNT;
  END IF;

  -- 5) Expurgo operacional: fica só o cadastro, como cliente, para o faturamento continuar.
  IF p_modo = 'operacional' THEN
    PERFORM public._exp_gatilhos('public.empresas'::regclass);
    UPDATE public.empresas
       SET is_tenant = false, is_cliente = true,
           empresa_pai_id = COALESCE(empresa_pai_id, NULLIF(v_minha, p_empresa))
     WHERE id = p_empresa;
  END IF;

  PERFORM public._exp_religar();

  SELECT jsonb_build_object(
    'modo', p_modo, 'empresa', e.nome, 'logins', v_logins,
    'tabelas', COALESCE((SELECT jsonb_agg(jsonb_build_object('tabela', x.tabela, 'acao', x.acao, 'qtd', x.qtd) ORDER BY x.acao, x.tabela)
                         FROM (SELECT tabela, acao, sum(qtd) AS qtd FROM _exp_log GROUP BY 1, 2) x), '[]'::jsonb))
    INTO v_resumo;
  INSERT INTO public.empresas_expurgos (alvo_id, alvo_nome, alvo_documento, modo, executado_por, executado_por_nome, resumo)
  VALUES (p_empresa, e.nome, e.cnpj_cpf, p_modo, v_uid, v_meu_nome, v_resumo);
  RETURN v_resumo;
END $$;

REVOKE ALL ON FUNCTION public._exp_preparar(uuid), public._exp_colunas(), public._exp_filtro(regclass, text),
  public._exp_gatilhos(regclass), public._exp_religar(), public._exp_anotar(regclass, text, bigint),
  public._exp_apagar(regclass, text, boolean, boolean, int, oid[]), public._exp_bloqueios(uuid),
  public._exp_acao_vinculo(text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._exp_autorizado(), public.fn_empresa_expurgo_diagnostico(uuid),
  public.fn_empresa_situacao(uuid, boolean), public.fn_empresa_expurgar(uuid, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._exp_autorizado(), public.fn_empresa_expurgo_diagnostico(uuid),
  public.fn_empresa_situacao(uuid, boolean), public.fn_empresa_expurgar(uuid, text, text, boolean) TO authenticated;

COMMIT;
NOTIFY pgrst, 'reload schema';
