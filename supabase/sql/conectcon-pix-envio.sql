-- Pagamentos pelo banco integrado em Contas a Pagar: Pix na chave do fornecedor e boleto pela linha digitável.
-- Rode no SQL Editor do banco próprio. Pode rodar mais de uma vez, inclusive sobre a versão anterior (só Pix).
-- Requer: conectcon-parceiros-bancario.sql, conectcon-financeiro-procedures-seguranca.sql (fin_rpc_empresa)
--         e conectcon-financeiro-administradoras.sql (cond_financeiro_permissao).
-- Depois, publique a função "banco-cobranca" versão 6 (supabase/external/banco-cobranca-v6.ts).
-- Versão 6: o boleto pode ser pago por um valor diferente do saldo (juros e multa do boleto vencido, ou desconto).
-- Regras de situação espelhadas em src/lib/pix-envio.ts (testado). Este script não envia nenhum pagamento.

CREATE TABLE IF NOT EXISTS public.financeiro_pix_envios (
  id uuid PRIMARY KEY,                       -- também é a chave de idempotência enviada ao banco
  empresa_id uuid NOT NULL,
  titulo_id uuid NOT NULL,
  conta_bancaria_id uuid NOT NULL,
  parceiro_id uuid,
  valor numeric(14,2) NOT NULL CHECK (valor > 0),
  pix_tipo text,
  pix_chave text,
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
-- Boleto usa a mesma tabela: um título nunca tem Pix e boleto em andamento ao mesmo tempo.
ALTER TABLE public.financeiro_pix_envios ADD COLUMN IF NOT EXISTS meio text NOT NULL DEFAULT 'pix';
ALTER TABLE public.financeiro_pix_envios ADD COLUMN IF NOT EXISTS linha_digitavel text;
ALTER TABLE public.financeiro_pix_envios ALTER COLUMN pix_chave DROP NOT NULL;
-- Quanto do saldo do título este pagamento quita. No boleto pago com juros, multa ou desconto difere do valor que sai da conta.
ALTER TABLE public.financeiro_pix_envios ADD COLUMN IF NOT EXISTS valor_titulo numeric(14,2);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financeiro_pix_envios_meio_destino') THEN
    ALTER TABLE public.financeiro_pix_envios ADD CONSTRAINT financeiro_pix_envios_meio_destino CHECK (
      (meio = 'pix' AND nullif(pix_chave, '') IS NOT NULL) OR (meio = 'boleto' AND linha_digitavel ~ '^[0-9]{44,48}$'));
  END IF;
END $$;
-- Um único pagamento em andamento por título (Pix ou boleto): impede pagamento em dobro.
CREATE UNIQUE INDEX IF NOT EXISTS financeiro_pix_envios_titulo_vivo ON public.financeiro_pix_envios(titulo_id)
  WHERE status IN ('enviando','processando','aguardando_aprovacao','agendado','incerto');
CREATE INDEX IF NOT EXISTS financeiro_pix_envios_empresa ON public.financeiro_pix_envios(empresa_id, criado_em DESC);
ALTER TABLE public.financeiro_pix_envios ENABLE ROW LEVEL SECURITY;
-- Sem políticas diretas: toda leitura/gravação passa pelas procedures abaixo.
REVOKE ALL ON TABLE public.financeiro_pix_envios FROM PUBLIC, anon, authenticated;

-- Quem pode pagar pelo banco (Pix ou boleto): quem pode alterar Contas a Pagar. Regra em um só lugar.
CREATE OR REPLACE FUNCTION public._pix_envio_pode() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(public.cond_financeiro_permissao('alterar', '/financeiro/pagar'), false)
$$;

CREATE OR REPLACE FUNCTION public._pix_envio_json(e public.financeiro_pix_envios) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('id', e.id, 'titulo_id', e.titulo_id, 'conta_bancaria_id', e.conta_bancaria_id,
    'meio', e.meio, 'linha_digitavel', e.linha_digitavel, 'valor', e.valor, 'valor_titulo', coalesce(e.valor_titulo, e.valor), 'pix_tipo', e.pix_tipo, 'pix_chave', e.pix_chave, 'favorecido', e.favorecido, 'status', e.status,
    'codigo_solicitacao', e.codigo_solicitacao, 'status_banco', e.status_banco, 'erro', e.erro,
    'criado_em', e.criado_em, 'atualizado_em', e.atualizado_em)
$$;

-- Reserva o pagamento: confere permissão, título, saldo, conta e destino, e garante um único pagamento em andamento.
-- Saldo, chave e linha vêm dos dados salvos; valor parcial Pix é validado contra o saldo, sob lock.
-- Boleto: o valor informado é o que sai da conta (com juros e multa, ou com desconto) e quita todo o saldo em aberto.
CREATE OR REPLACE FUNCTION public._pag_banco_reservar(p_meio text, p_titulo_id uuid, p_conta_id uuid, p_pedido_id uuid, p_valor numeric) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t jsonb; v_emp uuid; v_parc uuid; v_saldo numeric; c jsonb; b public.parceiros_bancarios%ROWTYPE;
  e public.financeiro_pix_envios%ROWTYPE; v_nome text; v_linha text; v_valor numeric;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Faça login novamente.'; END IF;
  IF p_meio NOT IN ('pix', 'boleto') OR p_titulo_id IS NULL OR p_conta_id IS NULL OR p_pedido_id IS NULL THEN RAISE EXCEPTION 'Pedido inválido.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('pix:' || p_titulo_id::text, 0));
  SELECT to_jsonb(x) INTO t FROM public.financeiro_titulos x WHERE x.id = p_titulo_id FOR UPDATE;
  v_emp := nullif(t->>'empresa_id', '')::uuid;
  IF t IS NULL OR v_emp IS NULL OR public.fin_rpc_empresa(v_emp) IS DISTINCT FROM v_emp OR NOT public._pix_envio_pode() THEN
    RAISE EXCEPTION 'Sem permissão para pagar este título.';
  END IF;
  SELECT * INTO e FROM public.financeiro_pix_envios x WHERE x.id = p_pedido_id;
  IF FOUND THEN
    IF e.titulo_id <> p_titulo_id OR e.meio <> p_meio THEN RAISE EXCEPTION 'Pedido inválido.'; END IF;
    RETURN jsonb_build_object('assumido', false, 'envio', public._pix_envio_json(e));
  END IF;
  IF t->>'tipo' IS DISTINCT FROM 'pagar' THEN RAISE EXCEPTION 'Só contas a pagar podem ser pagas pelo banco.'; END IF;
  IF coalesce(t->>'status', 'aberto') IN ('pago', 'cancelado') THEN RAISE EXCEPTION 'Este título já está pago ou cancelado.'; END IF;
  v_saldo := round(coalesce((t->>'valor')::numeric, 0) - coalesce((t->>'valor_pago')::numeric, 0), 2);
  IF v_saldo <= 0 THEN RAISE EXCEPTION 'Este título não tem saldo a pagar.'; END IF;
  IF p_valor IS NOT NULL AND p_meio = 'pix' AND (p_valor::text IN ('NaN','Infinity','-Infinity') OR p_valor <= 0 OR p_valor > v_saldo OR p_valor <> round(p_valor, 2)) THEN
    RAISE EXCEPTION 'Valor do Pix inválido: informe um valor maior que zero, com até dois decimais, e não superior ao saldo em aberto.';
  END IF;
  IF p_valor IS NOT NULL AND p_meio = 'boleto' AND (p_valor::text IN ('NaN','Infinity','-Infinity') OR p_valor <= 0 OR p_valor <> round(p_valor, 2)) THEN
    RAISE EXCEPTION 'Valor do boleto inválido: informe um valor maior que zero, com até dois decimais.';
  END IF;
  v_valor := coalesce(p_valor, v_saldo);
  IF EXISTS (SELECT 1 FROM public.financeiro_pix_envios x WHERE x.titulo_id = p_titulo_id
      AND x.status IN ('enviando','processando','aguardando_aprovacao','agendado','incerto')) THEN
    RAISE EXCEPTION 'Já existe um pagamento pelo banco em andamento para este título. Acompanhe a situação antes de enviar outro.';
  END IF;
  SELECT to_jsonb(x) INTO c FROM public.financeiro_contas_bancarias x WHERE x.id = p_conta_id AND x.empresa_id = v_emp;
  IF c IS NULL THEN RAISE EXCEPTION 'Conta bancária não encontrada nesta empresa.'; END IF;
  IF nullif(c->>'provedor_api', '') IS NULL OR coalesce(c->>'api_ativo', 'false') <> 'true' THEN
    RAISE EXCEPTION 'Esta conta não tem integração bancária ativa.';
  END IF;
  v_parc := nullif(t->>'parceiro_id', '')::uuid;
  SELECT * INTO b FROM public.parceiros_bancarios x WHERE x.empresa_id = v_emp AND x.parceiro_id = v_parc;
  IF p_meio = 'pix' THEN
    IF nullif(b.pix_chave, '') IS NULL THEN RAISE EXCEPTION 'O fornecedor não tem chave Pix cadastrada.'; END IF;
  ELSE
    v_linha := regexp_replace(coalesce(t->>'linha_digitavel', ''), '\D', '', 'g');
    IF length(v_linha) NOT IN (44, 47, 48) THEN
      RAISE EXCEPTION 'Informe a linha digitável do boleto na conta a pagar antes de pagar pelo banco.';
    END IF;
  END IF;
  v_nome := coalesce(nullif(b.favorecido_nome, ''), (SELECT coalesce(nullif(to_jsonb(p)->>'nome_fantasia', ''), to_jsonb(p)->>'razao_social')
    FROM public.parceiros p WHERE p.id = v_parc LIMIT 1));
  INSERT INTO public.financeiro_pix_envios (id, empresa_id, titulo_id, conta_bancaria_id, parceiro_id, valor, valor_titulo, meio, pix_tipo, pix_chave, linha_digitavel, favorecido, criado_por)
  VALUES (p_pedido_id, v_emp, p_titulo_id, p_conta_id, v_parc, v_valor, CASE WHEN p_meio = 'boleto' THEN v_saldo ELSE v_valor END, p_meio,
    CASE WHEN p_meio = 'pix' THEN b.pix_tipo END, CASE WHEN p_meio = 'pix' THEN b.pix_chave END, v_linha, v_nome, auth.uid())
  RETURNING * INTO e;
  RETURN jsonb_build_object('assumido', true, 'envio', public._pix_envio_json(e),
    'descricao', left(coalesce(t->>'descricao', 'Pagamento'), 140), 'vencimento', left(t->>'vencimento', 10));
END $$;

-- Mantém a assinatura antiga para Pix integral e boleto, sem alterar chamadas já publicadas.
CREATE OR REPLACE FUNCTION public._pag_banco_reservar(p_meio text, p_titulo_id uuid, p_conta_id uuid, p_pedido_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT public._pag_banco_reservar(p_meio, p_titulo_id, p_conta_id, p_pedido_id, NULL)
$$;

-- Nome próprio evita ambiguidade de sobrecarga no PostgREST. Nunca dá fallback ao saldo integral.
CREATE OR REPLACE FUNCTION public.fn_pix_envio_reservar_valor(p_titulo_id uuid, p_conta_id uuid, p_pedido_id uuid, p_valor numeric) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_valor IS NULL THEN RAISE EXCEPTION 'Informe o valor do Pix.'; END IF;
  RETURN public._pag_banco_reservar('pix', p_titulo_id, p_conta_id, p_pedido_id, p_valor);
END $$;

CREATE OR REPLACE FUNCTION public.fn_pix_envio_reservar(p_titulo_id uuid, p_conta_id uuid, p_pedido_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT public._pag_banco_reservar('pix', p_titulo_id, p_conta_id, p_pedido_id)
$$;

-- Boleto: paga pela linha digitável gravada na conta a pagar, pelo valor em aberto.
CREATE OR REPLACE FUNCTION public.fn_boleto_pagamento_reservar(p_titulo_id uuid, p_conta_id uuid, p_pedido_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT public._pag_banco_reservar('boleto', p_titulo_id, p_conta_id, p_pedido_id)
$$;

-- Boleto com valor informado (vencido com juros e multa, ou com desconto). Nome próprio, como no Pix: nunca dá fallback ao saldo.
CREATE OR REPLACE FUNCTION public.fn_boleto_pagamento_reservar_valor(p_titulo_id uuid, p_conta_id uuid, p_pedido_id uuid, p_valor numeric) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_valor IS NULL THEN RAISE EXCEPTION 'Informe o valor do boleto.'; END IF;
  RETURN public._pag_banco_reservar('boleto', p_titulo_id, p_conta_id, p_pedido_id, p_valor);
END $$;

-- Lê um pagamento (Pix ou boleto) para acompanhar a situação (mesma permissão do envio).
CREATE OR REPLACE FUNCTION public.fn_pix_envio_ler(p_envio_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE e public.financeiro_pix_envios%ROWTYPE;
BEGIN
  SELECT * INTO e FROM public.financeiro_pix_envios x WHERE x.id = p_envio_id;
  IF NOT FOUND OR public.fin_rpc_empresa(e.empresa_id) IS DISTINCT FROM e.empresa_id OR NOT public._pix_envio_pode() THEN
    RAISE EXCEPTION 'Sem permissão para este pagamento.';
  END IF;
  RETURN public._pix_envio_json(e);
END $$;

-- Grava a resposta do banco. Só o motor bancário (service_role) chama. "Pago" é definitivo e baixa o título uma única vez.
CREATE OR REPLACE FUNCTION public.fn_pix_envio_concluir(p_envio_id uuid, p_status text, p_codigo text DEFAULT NULL,
  p_status_banco text DEFAULT NULL, p_end_to_end text DEFAULT NULL, p_erro text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e public.financeiro_pix_envios%ROWTYPE; t jsonb; v_pago numeric; v_aviso text; v_quita numeric;
BEGIN
  IF p_status NOT IN ('processando','aguardando_aprovacao','agendado','pago','falhou','incerto') THEN RAISE EXCEPTION 'Situação inválida.'; END IF;
  SELECT * INTO e FROM public.financeiro_pix_envios x WHERE x.id = p_envio_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Envio não encontrado.'; END IF;
  IF e.status = 'pago' OR (e.status = 'falhou' AND p_status <> 'pago') THEN RETURN public._pix_envio_json(e); END IF;
  IF p_status = 'pago' THEN
    SELECT to_jsonb(x) INTO t FROM public.financeiro_titulos x WHERE x.id = e.titulo_id FOR UPDATE;
    IF t IS NOT NULL AND coalesce(t->>'status', 'aberto') NOT IN ('pago', 'cancelado') THEN
      -- valor_pago recebe o que saiu da conta; o saldo quitado (valor_titulo) decide a baixa, e a diferença vira juros ou desconto.
      v_quita := coalesce(e.valor_titulo, e.valor);
      v_pago := round(coalesce((t->>'valor_pago')::numeric, 0) + e.valor, 2);
      UPDATE public.financeiro_titulos x SET valor_pago = v_pago,
        juros = CASE WHEN e.valor > v_quita THEN round(coalesce(x.juros, 0) + e.valor - v_quita, 2) ELSE x.juros END,
        desconto = CASE WHEN e.valor < v_quita THEN round(coalesce(x.desconto, 0) + v_quita - e.valor, 2) ELSE x.desconto END, pago_em = (now() AT TIME ZONE 'America/Sao_Paulo')::date,
        forma_pagamento = CASE WHEN e.meio = 'boleto' THEN 'Boleto' ELSE 'Pix' END, conta_bancaria_id = e.conta_bancaria_id, agendado_para = NULL,
        status = CASE WHEN round(coalesce(x.valor_pago, 0) + v_quita, 2) >= round(coalesce(x.valor, 0), 2) THEN 'pago' ELSE x.status END
      WHERE x.id = e.titulo_id;
    ELSE
      v_aviso := 'O banco confirmou o pagamento, mas o título já estava baixado. Confira se houve pagamento em dobro.';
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
    RAISE EXCEPTION 'Sem permissão para este pagamento.';
  END IF;
  IF e.status NOT IN ('enviando', 'incerto') OR e.codigo_solicitacao IS NOT NULL THEN
    RAISE EXCEPTION 'Este pagamento tem protocolo no banco. Use Atualizar situação.';
  END IF;
  IF e.criado_em > now() - interval '10 minutes' THEN
    RAISE EXCEPTION 'Aguarde 10 minutos após o envio e confira o extrato antes de liberar.';
  END IF;
  UPDATE public.financeiro_pix_envios x SET status = 'falhou', atualizado_em = now(),
    erro = 'Liberado manualmente após conferência do extrato.' WHERE x.id = p_envio_id RETURNING * INTO e;
  RETURN public._pix_envio_json(e);
END $$;

-- Último pagamento pelo banco de cada título da empresa: em andamento ou dos últimos 30 dias (selo em Contas a Pagar).
DROP FUNCTION IF EXISTS public.fn_pix_envios_titulos(uuid);
CREATE FUNCTION public.fn_pix_envios_titulos(p_empresa_id uuid DEFAULT NULL)
RETURNS TABLE (titulo_id uuid, id uuid, status text, valor numeric, erro text, tem_protocolo boolean, conta_bancaria_id uuid,
  pix_tipo text, pix_chave text, favorecido text, criado_em timestamptz, meio text, linha_digitavel text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT ON (e.titulo_id) e.titulo_id, e.id, e.status, e.valor, e.erro, e.codigo_solicitacao IS NOT NULL,
         e.conta_bancaria_id, e.pix_tipo, e.pix_chave, e.favorecido, e.criado_em, e.meio, e.linha_digitavel
  FROM public.financeiro_pix_envios e
  WHERE e.empresa_id = public.fin_rpc_empresa(p_empresa_id)
    AND (e.status IN ('enviando','processando','aguardando_aprovacao','agendado','incerto') OR e.atualizado_em > now() - interval '30 days')
  ORDER BY e.titulo_id, e.criado_em DESC;
$$;

REVOKE ALL ON FUNCTION public._pix_envio_pode() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._pix_envio_json(public.financeiro_pix_envios) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._pag_banco_reservar(text, uuid, uuid, uuid, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_pix_envio_reservar_valor(uuid, uuid, uuid, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._pag_banco_reservar(text, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_pix_envio_reservar(uuid, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_boleto_pagamento_reservar(uuid, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_boleto_pagamento_reservar_valor(uuid, uuid, uuid, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_pix_envio_ler(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_pix_envio_liberar(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_pix_envios_titulos(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_pix_envio_concluir(uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._pix_envio_pode() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pix_envio_reservar_valor(uuid, uuid, uuid, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pix_envio_reservar(uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_boleto_pagamento_reservar(uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_boleto_pagamento_reservar_valor(uuid, uuid, uuid, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pix_envio_ler(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pix_envio_liberar(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pix_envios_titulos(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pix_envio_concluir(uuid, text, text, text, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
