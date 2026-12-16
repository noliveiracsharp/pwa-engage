-- Atende.ai — Cotação de Compras online (link do fornecedor)
-- Rode no SQL Editor do Supabase.

ALTER TABLE public.cotacoes_fornecedores
  ADD COLUMN IF NOT EXISTS token_publico uuid DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS visualizado_em timestamptz,
  ADD COLUMN IF NOT EXISTS condicao_pagamento text,
  ADD COLUMN IF NOT EXISTS frete text,
  ADD COLUMN IF NOT EXISTS observacao_geral text;
UPDATE public.cotacoes_fornecedores SET token_publico = gen_random_uuid() WHERE token_publico IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS cotacoes_fornecedores_token_uk ON public.cotacoes_fornecedores(token_publico);

ALTER TABLE public.cotacoes_precos ADD COLUMN IF NOT EXISTS marca text;

-- Leitura pública pelo token (só dados desta cotação e deste fornecedor)
CREATE OR REPLACE FUNCTION public.obter_cotacao_publica(_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_cf public.cotacoes_fornecedores%ROWTYPE; v_cot public.cotacoes%ROWTYPE;
BEGIN
  SELECT * INTO v_cf FROM public.cotacoes_fornecedores WHERE token_publico = _token;
  IF NOT FOUND THEN RETURN jsonb_build_object('encontrado', false); END IF;
  SELECT * INTO v_cot FROM public.cotacoes WHERE id = v_cf.cotacao_id;

  UPDATE public.cotacoes_fornecedores SET visualizado_em = COALESCE(visualizado_em, now()) WHERE id = v_cf.id;

  RETURN jsonb_build_object(
    'encontrado', true,
    'cotacao', jsonb_build_object('numero', v_cot.numero, 'titulo', v_cot.titulo, 'status', v_cot.status),
    'participacao', jsonb_build_object(
      'respondido', v_cf.respondido, 'data_resposta', v_cf.data_resposta,
      'condicao_pagamento', v_cf.condicao_pagamento, 'frete', v_cf.frete, 'observacao_geral', v_cf.observacao_geral),
    'fornecedor', (SELECT jsonb_build_object('nome', COALESCE(p.nome_fantasia, p.razao_social)) FROM public.parceiros p WHERE p.id = v_cf.fornecedor_id),
    'empresa', (SELECT jsonb_build_object(
        'nome', COALESCE(to_jsonb(e)->>'nome_fantasia', to_jsonb(e)->>'razao_social', to_jsonb(e)->>'nome'),
        'logo', to_jsonb(e)->>'logo', 'telefone', to_jsonb(e)->>'telefone')
      FROM public.empresas e WHERE e.id = v_cot.empresa_id),
    'itens', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ci.id, 'quantidade', ci.quantidade,
        'descricao', it.descricao, 'codigo', it.codigo,
        'preco_unitario', pr.preco_unitario, 'prazo_dias', pr.prazo_dias,
        'disponivel', pr.disponivel, 'marca', pr.marca, 'observacao', pr.observacao) ORDER BY it.descricao)
      FROM public.cotacoes_itens ci
      LEFT JOIN public.itens it ON it.id = ci.item_id
      LEFT JOIN public.cotacoes_precos pr ON pr.cotacao_item_id = ci.id AND pr.fornecedor_id = v_cf.fornecedor_id
      WHERE ci.cotacao_id = v_cf.cotacao_id), '[]'::jsonb)
  );
END $$;
GRANT EXECUTE ON FUNCTION public.obter_cotacao_publica(uuid) TO anon, authenticated;

-- Envio da resposta do fornecedor
-- _itens: [{ "id": cotacao_item_id, "preco_unitario": n, "prazo_dias": n, "disponivel": bool, "marca": "", "observacao": "" }]
CREATE OR REPLACE FUNCTION public.salvar_cotacao_publica(
  _token uuid, _itens jsonb, _condicao_pagamento text, _frete text, _observacao text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_cf public.cotacoes_fornecedores%ROWTYPE; v_status text; v_total numeric := 0; r jsonb;
BEGIN
  SELECT * INTO v_cf FROM public.cotacoes_fornecedores WHERE token_publico = _token;
  IF NOT FOUND THEN RETURN jsonb_build_object('sucesso', false, 'mensagem', 'Cotação não encontrada.'); END IF;
  SELECT status INTO v_status FROM public.cotacoes WHERE id = v_cf.cotacao_id;
  IF v_status IN ('aprovado', 'cancelado') THEN
    RETURN jsonb_build_object('sucesso', false, 'mensagem', 'Esta cotação já foi encerrada e não aceita mais respostas.');
  END IF;

  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(_itens, '[]'::jsonb)) LOOP
    -- só itens desta cotação
    IF NOT EXISTS (SELECT 1 FROM public.cotacoes_itens WHERE id = (r->>'id')::uuid AND cotacao_id = v_cf.cotacao_id) THEN CONTINUE; END IF;
    INSERT INTO public.cotacoes_precos (cotacao_id, cotacao_item_id, fornecedor_id, preco_unitario, prazo_dias, disponivel, marca, observacao)
    VALUES (
      v_cf.cotacao_id, (r->>'id')::uuid, v_cf.fornecedor_id,
      GREATEST(COALESCE((r->>'preco_unitario')::numeric, 0), 0),
      GREATEST(COALESCE((r->>'prazo_dias')::int, 0), 0),
      COALESCE((r->>'disponivel')::boolean, true) AND COALESCE((r->>'preco_unitario')::numeric, 0) > 0,
      left(NULLIF(trim(r->>'marca'), ''), 120), left(NULLIF(trim(r->>'observacao'), ''), 500))
    ON CONFLICT (cotacao_item_id, fornecedor_id) DO UPDATE SET
      preco_unitario = EXCLUDED.preco_unitario, prazo_dias = EXCLUDED.prazo_dias,
      disponivel = EXCLUDED.disponivel, marca = EXCLUDED.marca, observacao = EXCLUDED.observacao;
  END LOOP;

  SELECT COALESCE(SUM(pr.preco_unitario * ci.quantidade), 0) INTO v_total
  FROM public.cotacoes_precos pr JOIN public.cotacoes_itens ci ON ci.id = pr.cotacao_item_id
  WHERE pr.fornecedor_id = v_cf.fornecedor_id AND ci.cotacao_id = v_cf.cotacao_id AND pr.disponivel;

  UPDATE public.cotacoes_fornecedores SET
    respondido = true, data_resposta = now(), total_cotado = round(v_total, 2),
    condicao_pagamento = left(NULLIF(trim(_condicao_pagamento), ''), 200),
    frete = left(NULLIF(trim(_frete), ''), 20),
    observacao_geral = left(NULLIF(trim(_observacao), ''), 1000)
  WHERE id = v_cf.id;

  UPDATE public.cotacoes SET status = 'cotado' WHERE id = v_cf.cotacao_id AND status IN ('pendente', 'em_cotacao');
  RETURN jsonb_build_object('sucesso', true, 'total', round(v_total, 2));
END $$;
GRANT EXECUTE ON FUNCTION public.salvar_cotacao_publica(uuid, jsonb, text, text, text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
