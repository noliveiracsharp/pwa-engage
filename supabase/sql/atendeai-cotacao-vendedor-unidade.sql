-- Cotação: responsável (vendedor/comprador) no link do fornecedor + unidade de medida nos itens
ALTER TABLE public.cotacoes ADD COLUMN IF NOT EXISTS responsavel_nome text;
ALTER TABLE public.cotacoes ADD COLUMN IF NOT EXISTS responsavel_telefone text;
ALTER TABLE public.cotacoes_itens ADD COLUMN IF NOT EXISTS unidade text;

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
    'responsavel', jsonb_build_object('nome', v_cot.responsavel_nome, 'telefone', v_cot.responsavel_telefone),
    'participacao', jsonb_build_object(
      'respondido', v_cf.respondido, 'data_resposta', v_cf.data_resposta,
      'condicao_pagamento', v_cf.condicao_pagamento, 'frete', v_cf.frete, 'observacao_geral', v_cf.observacao_geral),
    'fornecedor', (SELECT jsonb_build_object('nome', COALESCE(p.nome_fantasia, p.razao_social)) FROM public.parceiros p WHERE p.id = v_cf.fornecedor_id),
    'empresa', (SELECT jsonb_build_object(
        'nome', COALESCE(to_jsonb(e)->>'nome_fantasia', to_jsonb(e)->>'razao_social', to_jsonb(e)->>'nome'),
        'logo', to_jsonb(e)->>'logo', 'telefone', COALESCE(to_jsonb(e)->>'telefone', to_jsonb(e)->>'telefone1'))
      FROM public.empresas e WHERE e.id = v_cot.empresa_id),
    'itens', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ci.id, 'quantidade', ci.quantidade, 'unidade', ci.unidade,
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

NOTIFY pgrst, 'reload schema';
