-- Rescisão contratual + Diagnóstico de Encerramento (síndico por link e equipe interna).
-- Rode no SQL Editor do banco próprio. Requer public.fin_rpc_empresa (conectcon-financeiro-procedures-seguranca.sql).
-- Regras de cálculo ficam em src/lib/rescisao.ts (testado); o banco só grava, valida escopo e executa o plano.

-- 1) Dados do contrato por cliente (por empresa: o cadastro em empresas é único no sistema)
CREATE TABLE IF NOT EXISTS public.clientes_contratos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  cliente_id uuid NOT NULL,
  numero text,
  inicio date,
  vigencia_meses int,
  taxa_ativacao numeric(14,2) NOT NULL DEFAULT 0,
  aviso_dias int NOT NULL DEFAULT 30,
  mensalidade numeric(14,2) NOT NULL DEFAULT 0,
  observacao text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  UNIQUE (empresa_id, cliente_id)
);
ALTER TABLE public.clientes_contratos ENABLE ROW LEVEL SECURITY;

-- 2) Rescisões (um registro por pedido, vindo do síndico ou da equipe)
CREATE TABLE IF NOT EXISTS public.contratos_rescisoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  cliente_id uuid NOT NULL,
  token text UNIQUE,
  status text NOT NULL DEFAULT 'aguardando_cliente'
    CHECK (status IN ('aguardando_cliente','respondido','em_retencao','retido','efetivado','descartado')),
  canal text NOT NULL DEFAULT 'link_sindico',
  data_solicitacao date,
  respondente_nome text,
  respondente_cargo text,
  contato text,
  motivo text,
  motivo_outro text,
  classificacao text,
  origem_causa text,
  areas_falha text[] NOT NULL DEFAULT '{}',
  pilares jsonb NOT NULL DEFAULT '{}'::jsonb,
  decisao text,
  sugestao text,
  nps int CHECK (nps BETWEEN 0 AND 10),
  validar_gestor boolean NOT NULL DEFAULT false,
  aceite_custos boolean NOT NULL DEFAULT false,
  aceite_em timestamptz,
  aceite_ip text,
  calculo jsonb,
  observacao text,
  respondido_em timestamptz,
  efetivado_em timestamptz,
  efetivado_por uuid,
  titulos_cancelados int NOT NULL DEFAULT 0,
  titulos_criados int NOT NULL DEFAULT 0,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.contratos_rescisoes ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS contratos_rescisoes_cliente_idx ON public.contratos_rescisoes (empresa_id, cliente_id, created_at DESC);

-- Sem políticas diretas: toda leitura/gravação passa pelas procedures abaixo.

-- Contrato salvo ou, na falta, sugerido pela última Oferta do cliente.
CREATE OR REPLACE FUNCTION public.fn_contrato_cliente_base(v uuid, p_cliente uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT jsonb_build_object('numero', c.numero, 'inicio', c.inicio, 'vigencia_meses', c.vigencia_meses,
        'taxa_ativacao', c.taxa_ativacao, 'aviso_dias', c.aviso_dias, 'mensalidade', c.mensalidade,
        'observacao', c.observacao, 'salvo', true)
       FROM public.clientes_contratos c WHERE c.empresa_id = v AND c.cliente_id = p_cliente),
    (SELECT jsonb_build_object(
        'numero', to_jsonb(o)->>'numero',
        'inicio', COALESCE(NULLIF(to_jsonb(o)->>'dt_primeiro_faturamento',''), left(o.created_at::text, 10)),
        'vigencia_meses', NULLIF(to_jsonb(o)->>'vigencia_meses','')::numeric::int,
        'taxa_ativacao', COALESCE(NULLIF(to_jsonb(o)->>'taxa_instalacao','')::numeric, 0),
        'aviso_dias', 30,
        'mensalidade', COALESCE((SELECT t.valor FROM public.financeiro_titulos t
            WHERE t.empresa_id = v AND t.parceiro_id = p_cliente AND t.tipo = 'receber'
              AND t.categoria ILIKE 'mensalidade%' AND t.status <> 'cancelado'
            ORDER BY t.vencimento DESC LIMIT 1), 0),
        'salvo', false, 'sugerido_oferta', true)
       FROM public.orcamentos o
      WHERE o.empresa_id = v AND o.parceiro_id = p_cliente AND NULLIF(to_jsonb(o)->>'vigencia_meses','') IS NOT NULL
      ORDER BY o.created_at DESC LIMIT 1),
    jsonb_build_object('aviso_dias', 30, 'taxa_ativacao', 0, 'mensalidade',
      COALESCE((SELECT t.valor FROM public.financeiro_titulos t
          WHERE t.empresa_id = v AND t.parceiro_id = p_cliente AND t.tipo = 'receber'
            AND t.categoria ILIKE 'mensalidade%' AND t.status <> 'cancelado'
          ORDER BY t.vencimento DESC LIMIT 1), 0), 'salvo', false));
$$;
REVOKE ALL ON FUNCTION public.fn_contrato_cliente_base(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_cliente_da_empresa(v uuid, p_cliente uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.parceiros p WHERE p.id = p_cliente AND p.empresa_id = v)
      OR EXISTS (SELECT 1 FROM public.financeiro_titulos t WHERE t.empresa_id = v AND t.parceiro_id = p_cliente)
      OR EXISTS (SELECT 1 FROM public.orcamentos o WHERE o.empresa_id = v AND o.parceiro_id = p_cliente);
$$;
REVOKE ALL ON FUNCTION public.fn_cliente_da_empresa(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Painel interno: contrato, títulos a receber relevantes e histórico de rescisões.
CREATE OR REPLACE FUNCTION public.fn_contrato_cliente_ver(p_cliente_id uuid, p_empresa_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id);
BEGIN
  IF v IS NULL OR p_cliente_id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'contrato', public.fn_contrato_cliente_base(v, p_cliente_id),
    'titulos', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'descricao', t.descricao, 'categoria', t.categoria,
        'vencimento', t.vencimento, 'valor', t.valor, 'status', t.status) ORDER BY t.vencimento)
      FROM public.financeiro_titulos t
     WHERE t.empresa_id = v AND t.parceiro_id = p_cliente_id AND t.tipo = 'receber'
       AND t.status <> 'cancelado' AND t.vencimento >= current_date - 90), '[]'::jsonb),
    'rescisoes', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'token', r.token, 'status', r.status, 'canal', r.canal,
        'data_solicitacao', r.data_solicitacao, 'respondente_nome', r.respondente_nome, 'respondente_cargo', r.respondente_cargo,
        'contato', r.contato, 'motivo', r.motivo, 'motivo_outro', r.motivo_outro, 'classificacao', r.classificacao,
        'origem_causa', r.origem_causa, 'areas_falha', r.areas_falha, 'pilares', r.pilares, 'decisao', r.decisao,
        'sugestao', r.sugestao, 'nps', r.nps, 'validar_gestor', r.validar_gestor, 'aceite_custos', r.aceite_custos,
        'aceite_em', r.aceite_em, 'calculo', r.calculo, 'observacao', r.observacao, 'respondido_em', r.respondido_em,
        'efetivado_em', r.efetivado_em, 'titulos_cancelados', r.titulos_cancelados, 'titulos_criados', r.titulos_criados,
        'created_at', r.created_at) ORDER BY r.created_at DESC)
      FROM public.contratos_rescisoes r WHERE r.empresa_id = v AND r.cliente_id = p_cliente_id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.fn_contrato_cliente_salvar(p_cliente_id uuid, p_dados jsonb, p_empresa_id uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id);
BEGIN
  IF v IS NULL OR NOT public.fn_cliente_da_empresa(v, p_cliente_id) THEN RAISE EXCEPTION 'Sem permissão para este cliente.'; END IF;
  INSERT INTO public.clientes_contratos AS c (empresa_id, cliente_id, numero, inicio, vigencia_meses, taxa_ativacao, aviso_dias, mensalidade, observacao, updated_by)
  VALUES (v, p_cliente_id, NULLIF(p_dados->>'numero',''), NULLIF(p_dados->>'inicio','')::date,
          NULLIF(p_dados->>'vigencia_meses','')::int, COALESCE(NULLIF(p_dados->>'taxa_ativacao','')::numeric, 0),
          COALESCE(NULLIF(p_dados->>'aviso_dias','')::int, 30), COALESCE(NULLIF(p_dados->>'mensalidade','')::numeric, 0),
          NULLIF(p_dados->>'observacao',''), auth.uid())
  ON CONFLICT (empresa_id, cliente_id) DO UPDATE SET numero = EXCLUDED.numero, inicio = EXCLUDED.inicio,
    vigencia_meses = EXCLUDED.vigencia_meses, taxa_ativacao = EXCLUDED.taxa_ativacao, aviso_dias = EXCLUDED.aviso_dias,
    mensalidade = EXCLUDED.mensalidade, observacao = EXCLUDED.observacao, updated_at = now(), updated_by = auth.uid();
END $$;

-- Link do síndico: reaproveita o pedido ainda sem resposta.
CREATE OR REPLACE FUNCTION public.fn_rescisao_criar_link(p_cliente_id uuid, p_empresa_id uuid DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id); t text;
BEGIN
  IF v IS NULL OR NOT public.fn_cliente_da_empresa(v, p_cliente_id) THEN RAISE EXCEPTION 'Sem permissão para este cliente.'; END IF;
  SELECT r.token INTO t FROM public.contratos_rescisoes r
   WHERE r.empresa_id = v AND r.cliente_id = p_cliente_id AND r.status = 'aguardando_cliente' AND r.token IS NOT NULL
   ORDER BY r.created_at DESC LIMIT 1;
  IF t IS NOT NULL THEN RETURN t; END IF;
  t := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO public.contratos_rescisoes (empresa_id, cliente_id, token, status, canal, created_by)
  VALUES (v, p_cliente_id, t, 'aguardando_cliente', 'link_sindico', auth.uid());
  RETURN t;
END $$;

-- Grava as respostas (comum ao síndico e à equipe). Valida o obrigatório do Diagnóstico.
CREATE OR REPLACE FUNCTION public.fn_rescisao_aplicar(p_id uuid, p_dados jsonb, p_calculo jsonb, p_ip text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n int := NULLIF(p_dados->>'nps','')::int;
BEGIN
  IF COALESCE(btrim(p_dados->>'respondente_nome'),'') = '' OR COALESCE(p_dados->>'respondente_cargo','') = ''
     OR COALESCE(btrim(p_dados->>'contato'),'') = '' OR COALESCE(p_dados->>'motivo','') = ''
     OR COALESCE(p_dados->>'decisao','') = '' OR n IS NULL OR n NOT BETWEEN 0 AND 10
     OR (p_dados->>'motivo' = 'outro' AND COALESCE(btrim(p_dados->>'motivo_outro'),'') = '')
     OR (SELECT count(*) FROM jsonb_object_keys(COALESCE(p_dados->'pilares','{}'::jsonb))) < 4
     OR COALESCE((p_dados->>'aceite_custos')::boolean, false) = false THEN
    RAISE EXCEPTION 'Preencha todos os campos obrigatórios do diagnóstico.';
  END IF;
  UPDATE public.contratos_rescisoes SET
    respondente_nome = btrim(p_dados->>'respondente_nome'), respondente_cargo = p_dados->>'respondente_cargo',
    contato = btrim(p_dados->>'contato'), motivo = p_dados->>'motivo', motivo_outro = NULLIF(btrim(p_dados->>'motivo_outro'),''),
    classificacao = p_dados->>'classificacao', origem_causa = p_dados->>'origem_causa',
    areas_falha = COALESCE(ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_dados->'areas_falha','[]'::jsonb))), '{}'),
    pilares = p_dados->'pilares', decisao = p_dados->>'decisao', sugestao = NULLIF(btrim(p_dados->>'sugestao'),''), nps = n,
    validar_gestor = COALESCE((p_dados->>'validar_gestor')::boolean, false),
    aceite_custos = true, aceite_em = now(), aceite_ip = p_ip, calculo = p_calculo,
    data_solicitacao = COALESCE(NULLIF(p_dados->>'data_solicitacao','')::date, current_date),
    status = CASE WHEN p_dados->>'decisao' = 'avaliando' THEN 'em_retencao' ELSE 'respondido' END,
    respondido_em = now()
  WHERE id = p_id;
END $$;
REVOKE ALL ON FUNCTION public.fn_rescisao_aplicar(uuid, jsonb, jsonb, text) FROM PUBLIC, anon, authenticated;

-- Equipe registra pedido formal (e-mail, carta, WhatsApp, atendimento).
CREATE OR REPLACE FUNCTION public.fn_rescisao_registrar(p_cliente_id uuid, p_dados jsonb, p_calculo jsonb, p_empresa_id uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id); rid uuid;
BEGIN
  IF v IS NULL OR NOT public.fn_cliente_da_empresa(v, p_cliente_id) THEN RAISE EXCEPTION 'Sem permissão para este cliente.'; END IF;
  INSERT INTO public.contratos_rescisoes (empresa_id, cliente_id, status, canal, observacao, created_by)
  VALUES (v, p_cliente_id, 'respondido', COALESCE(NULLIF(p_dados->>'canal',''), 'email'), NULLIF(btrim(p_dados->>'observacao'),''), auth.uid())
  RETURNING id INTO rid;
  PERFORM public.fn_rescisao_aplicar(rid, p_dados, p_calculo, NULL);
  RETURN rid;
END $$;

-- Página pública do síndico (sem login): só dados do próprio pedido.
CREATE OR REPLACE FUNCTION public.fn_rescisao_publica_ver(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.contratos_rescisoes; c jsonb; e jsonb;
BEGIN
  IF p_token IS NULL OR length(p_token) < 32 THEN RETURN jsonb_build_object('encontrado', false); END IF;
  SELECT * INTO r FROM public.contratos_rescisoes WHERE token = p_token;
  IF NOT FOUND OR r.status = 'descartado' THEN RETURN jsonb_build_object('encontrado', false); END IF;
  SELECT to_jsonb(x) INTO c FROM public.empresas x WHERE x.id = r.cliente_id;
  SELECT to_jsonb(x) INTO e FROM public.empresas x WHERE x.id = r.empresa_id;
  RETURN jsonb_build_object('encontrado', true, 'status', r.status, 'respondido_em', r.respondido_em,
    'protocolo', upper(left(r.id::text, 8)),
    'cliente_nome', COALESCE(NULLIF(c->>'nome_fantasia',''), NULLIF(c->>'razao_social',''), c->>'nome'),
    'empresa_nome', COALESCE(NULLIF(e->>'nome_fantasia',''), NULLIF(e->>'razao_social',''), e->>'nome'),
    'empresa_logo', COALESCE(e->>'logo_url', e->>'logo'),
    'contrato', CASE WHEN r.status = 'aguardando_cliente' THEN public.fn_contrato_cliente_base(r.empresa_id, r.cliente_id) - 'observacao' ELSE NULL END);
END $$;

CREATE OR REPLACE FUNCTION public.fn_rescisao_publica_enviar(p_token text, p_dados jsonb, p_calculo jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.contratos_rescisoes; ip text;
BEGIN
  SELECT * INTO r FROM public.contratos_rescisoes WHERE token = p_token FOR UPDATE;
  IF NOT FOUND OR length(p_token) < 32 THEN RAISE EXCEPTION 'Link inválido.'; END IF;
  IF r.status <> 'aguardando_cliente' THEN RAISE EXCEPTION 'Este diagnóstico já foi respondido.'; END IF;
  BEGIN ip := split_part(current_setting('request.headers', true)::json->>'x-forwarded-for', ',', 1);
  EXCEPTION WHEN OTHERS THEN ip := NULL; END;
  PERFORM public.fn_rescisao_aplicar(r.id, p_dados - 'data_solicitacao', p_calculo, NULLIF(btrim(ip),''));
  RETURN jsonb_build_object('protocolo', upper(left(r.id::text, 8)));
END $$;

-- Status manual (retido, descartado) pela equipe.
CREATE OR REPLACE FUNCTION public.fn_rescisao_status(p_id uuid, p_status text, p_empresa_id uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id);
BEGIN
  IF v IS NULL OR p_status NOT IN ('retido','descartado','em_retencao','respondido') THEN RAISE EXCEPTION 'Operação não permitida.'; END IF;
  UPDATE public.contratos_rescisoes SET status = p_status WHERE id = p_id AND empresa_id = v AND status <> 'efetivado';
  IF NOT FOUND THEN RAISE EXCEPTION 'Rescisão não encontrada ou já efetivada.'; END IF;
END $$;

-- Efetivação: executa o plano calculado em src/lib/rescisao.ts, só sobre títulos abertos do próprio cliente.
CREATE OR REPLACE FUNCTION public.fn_rescisao_efetivar(p_id uuid, p_cancelar uuid[], p_novos jsonb, p_calculo jsonb, p_empresa_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id); r public.contratos_rescisoes; nc int := 0; nn int := 0; x jsonb;
BEGIN
  IF v IS NULL THEN RAISE EXCEPTION 'Sem permissão.'; END IF;
  SELECT * INTO r FROM public.contratos_rescisoes WHERE id = p_id AND empresa_id = v FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rescisão não encontrada.'; END IF;
  IF r.status = 'efetivado' THEN RAISE EXCEPTION 'Esta rescisão já foi efetivada.'; END IF;
  IF r.status NOT IN ('respondido','em_retencao') THEN RAISE EXCEPTION 'O diagnóstico ainda não foi respondido.'; END IF;

  UPDATE public.financeiro_titulos t SET status = 'cancelado'
   WHERE t.id = ANY(COALESCE(p_cancelar, '{}')) AND t.empresa_id = v AND t.parceiro_id = r.cliente_id
     AND t.tipo = 'receber' AND t.status = 'aberto';
  GET DIAGNOSTICS nc = ROW_COUNT;

  FOR x IN SELECT * FROM jsonb_array_elements(COALESCE(p_novos, '[]'::jsonb)) LOOP
    IF COALESCE((x->>'valor')::numeric, 0) <= 0 THEN CONTINUE; END IF;
    INSERT INTO public.financeiro_titulos (empresa_id, tipo, descricao, categoria, vencimento, valor, parceiro_id, origem_tipo, origem_id, parcela_n, status)
    VALUES (v, 'receber', left(x->>'descricao', 200), COALESCE(NULLIF(x->>'categoria',''), 'Rescisão contratual'),
            (x->>'vencimento')::date, round((x->>'valor')::numeric, 2), r.cliente_id, 'manual', NULL, 1, 'aberto');
    nn := nn + 1;
  END LOOP;

  UPDATE public.contratos_rescisoes SET status = 'efetivado', efetivado_em = now(), efetivado_por = auth.uid(),
    titulos_cancelados = nc, titulos_criados = nn, calculo = COALESCE(p_calculo, calculo) WHERE id = r.id;

  BEGIN
    INSERT INTO public.crm_interacoes (empresa_id, cliente_id, tipo, texto, ocorrido_em, usuario_id)
    VALUES (v, r.cliente_id, 'nota', 'Rescisão contratual efetivada. Motivo: ' || COALESCE(r.motivo_outro, r.motivo, '—')
      || ' · NPS ' || COALESCE(r.nps::text, '—') || ' · ' || nc || ' título(s) cancelado(s), ' || nn || ' lançado(s).', now(), auth.uid());
  EXCEPTION WHEN OTHERS THEN NULL; -- CRM do cliente ainda não instalado: não impede a rescisão
  END;
  RETURN jsonb_build_object('cancelados', nc, 'criados', nn);
END $$;

REVOKE ALL ON FUNCTION public.fn_contrato_cliente_ver(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_contrato_cliente_salvar(uuid, jsonb, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_rescisao_criar_link(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_rescisao_registrar(uuid, jsonb, jsonb, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_rescisao_status(uuid, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_rescisao_efetivar(uuid, uuid[], jsonb, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_contrato_cliente_ver(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_contrato_cliente_salvar(uuid, jsonb, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_rescisao_criar_link(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_rescisao_registrar(uuid, jsonb, jsonb, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_rescisao_status(uuid, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_rescisao_efetivar(uuid, uuid[], jsonb, jsonb, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_rescisao_publica_ver(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_rescisao_publica_enviar(text, jsonb, jsonb) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
