-- Atende.ai — Link público do Pedido de Compra (/pedido/:token)
-- Rode inteiro no SQL Editor.

ALTER TABLE public.pedidos_compra ADD COLUMN IF NOT EXISTS token_publico uuid DEFAULT gen_random_uuid();
UPDATE public.pedidos_compra SET token_publico = gen_random_uuid() WHERE token_publico IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS pedidos_compra_token_uk ON public.pedidos_compra(token_publico);

CREATE OR REPLACE FUNCTION public.obter_pedido_compra_publico(_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_p public.pedidos_compra%ROWTYPE;
BEGIN
  SELECT * INTO v_p FROM public.pedidos_compra WHERE token_publico = _token;
  IF NOT FOUND THEN RETURN jsonb_build_object('encontrado', false); END IF;
  RETURN jsonb_build_object(
    'encontrado', true,
    'pedido', jsonb_build_object('numero', v_p.numero, 'status', v_p.status, 'total', v_p.total,
      'condicao_pagamento', v_p.condicao_pagamento, 'frete', v_p.frete, 'prazo_entrega_dias', v_p.prazo_entrega_dias,
      'observacao', v_p.observacao, 'enviado_em', v_p.enviado_em, 'criado_em', v_p.created_at),
    'fornecedor', (SELECT jsonb_build_object('nome', COALESCE(p.nome_fantasia, p.razao_social)) FROM public.parceiros p WHERE p.id = v_p.fornecedor_id),
    'empresa', (SELECT jsonb_build_object(
        'nome', COALESCE(to_jsonb(e)->>'titulo', to_jsonb(e)->>'nome_fantasia', to_jsonb(e)->>'razao_social', to_jsonb(e)->>'nome'),
        'logo', to_jsonb(e)->>'logo', 'telefone', to_jsonb(e)->>'telefone', 'cnpj', to_jsonb(e)->>'cnpj')
      FROM public.empresas e WHERE e.id = v_p.empresa_id),
    'itens', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('codigo', it.codigo, 'descricao', it.descricao,
        'quantidade', pi.quantidade, 'preco_unitario', pi.preco_unitario, 'total', pi.total) ORDER BY it.descricao)
      FROM public.pedidos_compra_itens pi LEFT JOIN public.itens it ON it.id = pi.item_id
      WHERE pi.pedido_id = v_p.id), '[]'::jsonb)
  );
END $$;
GRANT EXECUTE ON FUNCTION public.obter_pedido_compra_publico(uuid) TO anon, authenticated;
