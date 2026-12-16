-- Envio de Pix a fornecedores pelo banco integrado (Contas a Pagar).
-- Rode no SQL Editor do banco próprio. Pode rodar mais de uma vez.
-- Requer: conectcon-parceiros-bancario.sql, conectcon-financeiro-procedures-seguranca.sql (fin_rpc_empresa)
--         e conectcon-financeiro-administradoras.sql (cond_financeiro_permissao).
-- Depois, publique a função "banco-cobranca" versão 3 (pasta edge-function-banco-cobranca_v3 em Files).
-- Regras de situação espelhadas em src/lib/pix-envio.ts (testado). Este script não envia nenhum Pix.

CREATE TABLE IF NOT EXISTS public.financeiro_pix_envios (
  id uuid PRIMARY KEY,                       -- também é a chave de idempotência enviada ao banco
  empresa_id uuid NOT NULL,
  titulo_id uuid NOT NULL,
  conta_bancaria_id uuid NOT NULL,
  parceiro_id uuid,
  valor numeric(14,2) NOT NULL CHECK (valor > 0),
  pix_tipo text,
  pix_chave text NOT NULL,
  favorecido text,
  status text NOT NULL DEFAULT 'enviando'
    CHECK (status IN ('enviando','processando','aguardando_aprovacao','agendado','pago','falhou','incerto')),
  codigo_solicitacao text,
  status_banco text,
  end_to_end text,
  erro text,
  criado_por uuid,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
-- Um único Pix em andamento por título: impede pagamento em dobro.
CREATE UNIQUE INDEX IF NOT EXISTS financeiro_pix_envios_titulo_vivo ON public.financeiro_pix_envios(titulo_id)
  WHERE status IN ('enviando','processando','aguardando_aprovacao','agendado','incerto');
CREATE INDEX IF NOT EXISTS financeiro_pix_envios_empresa ON public.financeiro_pix_envios(empresa_id, criado_em DESC);
ALTER TABLE public.financeiro_pix_envios ENABLE ROW LEVEL SECURITY;
-- Sem políticas diretas: toda leitura/gravação passa pelas procedures abaixo.
REVOKE ALL ON TABLE public.financeiro_pix_envios FROM PUBLIC, anon, authenticated;

-- Quem pode enviar Pix: quem pode alterar Contas a Pagar. Regra em um só lugar.
CREATE OR REPLACE FUNCTION public._pix_envio_pode() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(public.cond_financeiro_permissao('alterar', '/financeiro/pagar'), false)
$$;

CREATE OR REPLACE FUNCTION public._pix_envio_json(e public.financeiro_pix_envios) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('id', e.id, 'titulo_id', e.titulo_id, 'conta_bancaria_id', e.conta_bancaria_id,
    'valor', e.valor, 'pix_tipo', e.pix_tipo, 'pix_chave', e.pix_chave, 'favorecido', e.favorecido, 'status', e.status,
    'codigo_solicitacao', e.codigo_solicitacao, 'status_banco', e.status_banco, 'erro', e.erro,
    'criado_em', e.criado_em, 'atualizado_em', e.atualizado_em)
$$;

-- Reserva o envio: confere permissão, título, saldo, conta e chave, e garante um único Pix em andamento.
-- O valor e a chave vêm do banco de dados, nunca do navegador.
CREATE OR REPLACE FUNCTION public.fn_pix_envio_reservar(p_titulo_id uuid, p_conta_id uuid, p_pedido_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t jsonb; v_emp uuid; v_parc uuid; v_saldo numeric; c jsonb; b public.parceiros_bancarios%ROWTYPE;
  e public.financeiro_pix_envios%ROWTYPE; v_nome text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Faça login novamente.'; END IF;
  IF p_titulo_id IS NULL OR p_conta_id IS NULL OR p_pedido_id IS NULL THEN RAISE EXCEPTION 'Pedido inválido.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('pix:' || p_titulo_id::text, 0));
  SELECT to_jsonb(x) INTO t FROM public.financeiro_titulos x WHERE x.id = p_titulo_id;
  v_emp := nullif(t->>'empresa_id', '')::uuid;
  IF t IS NULL OR v_emp IS NULL OR public.fin_rpc_empresa(v_emp) IS DISTINCT FROM v_emp OR NOT public._pix_envio_pode() THEN
    RAISE EXCEPTION 'Sem permissão para pagar este título.';
  END IF;
  SELECT * INTO e FROM public.financeiro_pix_envios x WHERE x.id = p_pedido_id;
  IF FOUND THEN
    IF e.titulo_id <> p_titulo_id THEN RAISE EXCEPTION 'Pedido inválido.'; END IF;
    RETURN jsonb_build_object('assumido', false, 'envio', public._pix_envio_json(e));
  END IF;
  IF t->>'tipo' IS DISTINCT FROM 'pagar' THEN RAISE EXCEPTION 'Só contas a pagar podem ser pagas por Pix.'; END IF;
  IF coalesce(t->>'status', 'aberto') IN ('pago', 'cancelado') THEN RAISE EXCEPTION 'Este título já está pago ou cancelado.'; END IF;
  v_saldo := round(coalesce((t->>'valor')::numeric, 0) - coalesce((t->>'valor_pago')::numeric, 0), 2);
  IF v_saldo <= 0 THEN RAISE EXCEPTION 'Este título não tem saldo a pagar.'; END IF;
  IF EXISTS (SELECT 1 FROM public.financeiro_pix_envios x WHERE x.titulo_id = p_titulo_id
      AND x.status IN ('enviando','processando','aguardando_aprovacao','agendado','incerto')) THEN
    RAISE EXCEPTION 'Já existe um Pix em andamento para este título. Acompanhe a situação antes de enviar outro.';
  END IF;
  SELECT to_jsonb(x) INTO c FROM public.financeiro_contas_bancarias x WHERE x.id = p_conta_id AND x.empresa_id = v_emp;
  IF c IS NULL THEN RAISE EXCEPTION 'Conta bancária não encontrada nesta empresa.'; END IF;
  IF nullif(c->>'provedor_api', '') IS NULL OR coalesce(c->>'api_ativo', 'false') <> 'true' THEN
    RAISE EXCEPTION 'Esta conta não tem integração bancária ativa.';
  END IF;
  v_parc := nullif(t->>'parceiro_id', '')::uuid;
  SELECT * INTO b FROM public.parceiros_bancarios x WHERE x.empresa_id = v_emp AND x.parceiro_id = v_parc;
  IF NOT FOUND OR nullif(b.pix_chave, '') IS NULL THEN RAISE EXCEPTION 'O fornecedor não tem chave Pix cadastrada.'; END IF;
  v_nome := coalesce(nullif(b.favorecido_nome, ''), (SELECT coalesce(nullif(to_jsonb(p)->>'nome_fantasia', ''), to_jsonb(p)->>'razao_social')
    FROM public.parceiros p WHERE p.id = v_parc LIMIT 1));
  INSERT INTO public.financeiro_pix_envios (id, empresa_id, titulo_id, conta_bancaria_id, parceiro_id, valor, pix_tipo, pix_chave, favorecido, criado_por)
  VALUES (p_pedido_id, v_emp, p_titulo_id, p_conta_id, v_parc, v_saldo, b.pix_tipo, b.pix_chave, v_nome, auth.uid())
  RETURNING * INTO e;
  RETURN jsonb_build_object('assumido', true, 'envio', public._pix_envio_json(e), 'descricao', left(coalesce(t->>'descricao', 'Pagamento'), 140));
END $$;

-- Lê um envio para acompanhar a situação (mesma permissão do envio).
CREATE OR REPLACE FUNCTION public.fn_pix_envio_ler(p_envio_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE e public.financeiro_pix_envios%ROWTYPE;
BEGIN
  SELECT * INTO e FROM public.financeiro_pix_envios x WHERE x.id = p_envio_id;
  IF NOT FOUND OR public.fin_rpc_empresa(e.empresa_id) IS DISTINCT FROM e.empresa_id OR NOT public._pix_envio_pode() THEN
    RAISE EXCEPTION 'Sem permissão para este Pix.';
  END IF;
  RETURN public._pix_envio_json(e);
END $$;

-- Grava a resposta do banco. Só o motor bancário (service_role) chama. "Pago" é definitivo e baixa o título uma única vez.
CREATE OR REPLACE FUNCTION public.fn_pix_envio_concluir(p_envio_id uuid, p_status text, p_codigo text DEFAULT NULL,
  p_status_banco text DEFAULT NULL, p_end_to_end text DEFAULT NULL, p_erro text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e public.financeiro_pix_envios%ROWTYPE; t jsonb; v_pago numeric; v_aviso text;
BEGIN
  IF p_status NOT IN ('processando','aguardando_aprovacao','agendado','pago','falhou','incerto') THEN RAISE EXCEPTION 'Situação inválida.'; END IF;
  SELECT * INTO e FROM public.financeiro_pix_envios x WHERE x.id = p_envio_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Envio não encontrado.'; END IF;
  IF e.status = 'pago' OR (e.status = 'falhou' AND p_status <> 'pago') THEN RETURN public._pix_envio_json(e); END IF;
  IF p_status = 'pago' THEN
    SELECT to_jsonb(x) INTO t FROM public.financeiro_titulos x WHERE x.id = e.titulo_id FOR UPDATE;
    IF t IS NOT NULL AND coalesce(t->>'status', 'aberto') NOT IN ('pago', 'cancelado') THEN
      v_pago := round(coalesce((t->>'valor_pago')::numeric, 0) + e.valor, 2);
      UPDATE public.financeiro_titulos x SET valor_pago = v_pago, pago_em = (now() AT TIME ZONE 'America/Sao_Paulo')::date,
        forma_pagamento = 'Pix', conta_bancaria_id = e.conta_bancaria_id, agendado_para = NULL,
        status = CASE WHEN v_pago >= round(coalesce(x.valor, 0), 2) THEN 'pago' ELSE x.status END
      WHERE x.id = e.titulo_id;
    ELSE
      v_aviso := 'O banco confirmou o Pix, mas o título já estava baixado. Confira se houve pagamento em dobro.';
    END IF;
  END IF;
  UPDATE public.financeiro_pix_envios x SET status = p_status,
    codigo_solicitacao = coalesce(nullif(p_codigo, ''), x.codigo_solicitacao),
    status_banco = coalesce(nullif(p_status_banco, ''), x.status_banco),
    end_to_end = coalesce(nullif(p_end_to_end, ''), x.end_to_end),
    erro = CASE WHEN p_status = 'pago' THEN v_aviso WHEN p_status IN ('falhou', 'incerto') THEN left(nullif(p_erro, ''), 500) ELSE NULL END,
    atualizado_em = now()
  WHERE x.id = p_envio_id RETURNING * INTO e;
  RETURN public._pix_envio_json(e);
END $$;

-- Libera um envio que ficou sem resposta e sem protocolo do banco, depois de a pessoa conferir o extrato.
CREATE OR REPLACE FUNCTION public.fn_pix_envio_liberar(p_envio_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e public.financeiro_pix_envios%ROWTYPE;
BEGIN
  SELECT * INTO e FROM public.financeiro_pix_envios x WHERE x.id = p_envio_id FOR UPDATE;
  IF NOT FOUND OR public.fin_rpc_empresa(e.empresa_id) IS DISTINCT FROM e.empresa_id OR NOT public._pix_envio_pode() THEN
    RAISE EXCEPTION 'Sem permissão para este Pix.';
  END IF;
  IF e.status NOT IN ('enviando', 'incerto') OR e.codigo_solicitacao IS NOT NULL THEN
    RAISE EXCEPTION 'Este Pix tem protocolo no banco. Use Atualizar situação.';
  END IF;
  IF e.criado_em > now() - interval '10 minutes' THEN
    RAISE EXCEPTION 'Aguarde 10 minutos após o envio e confira o extrato antes de liberar.';
  END IF;
  UPDATE public.financeiro_pix_envios x SET status = 'falhou', atualizado_em = now(),
    erro = 'Liberado manualmente após conferência do extrato.' WHERE x.id = p_envio_id RETURNING * INTO e;
  RETURN public._pix_envio_json(e);
END $$;

-- Último Pix de cada título da empresa: em andamento ou dos últimos 30 dias (selo em Contas a Pagar).
CREATE OR REPLACE FUNCTION public.fn_pix_envios_titulos(p_empresa_id uuid DEFAULT NULL)
RETURNS TABLE (titulo_id uuid, id uuid, status text, valor numeric, erro text, tem_protocolo boolean, conta_bancaria_id uuid,
  pix_tipo text, pix_chave text, favorecido text, criado_em timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT ON (e.titulo_id) e.titulo_id, e.id, e.status, e.valor, e.erro, e.codigo_solicitacao IS NOT NULL,
         e.conta_bancaria_id, e.pix_tipo, e.pix_chave, e.favorecido, e.criado_em
  FROM public.financeiro_pix_envios e
  WHERE e.empresa_id = public.fin_rpc_empresa(p_empresa_id)
    AND (e.status IN ('enviando','processando','aguardando_aprovacao','agendado','incerto') OR e.atualizado_em > now() - interval '30 days')
  ORDER BY e.titulo_id, e.criado_em DESC;
$$;

REVOKE ALL ON FUNCTION public._pix_envio_pode() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._pix_envio_json(public.financeiro_pix_envios) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_pix_envio_reservar(uuid, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_pix_envio_ler(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_pix_envio_liberar(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_pix_envios_titulos(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_pix_envio_concluir(uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._pix_envio_pode() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pix_envio_reservar(uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pix_envio_ler(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pix_envio_liberar(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pix_envios_titulos(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pix_envio_concluir(uuid, text, text, text, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
