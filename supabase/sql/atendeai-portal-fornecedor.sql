-- Atende.ai — Cotações fase 3: Portal do Fornecedor (/fornecedor)
-- Acesso por CNPJ/CPF + telefone cadastrado no parceiro. Rode inteiro no SQL Editor.

CREATE OR REPLACE FUNCTION public.portal_fornecedor(p_documento text, p_telefone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_doc text := regexp_replace(coalesce(p_documento, ''), '\D', '', 'g');
  v_tel text := right(regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g'), 10);
  v_ids uuid[];
  v_nome text;
BEGIN
  IF length(v_doc) < 11 OR length(v_tel) < 10 THEN RETURN NULL; END IF;

  SELECT array_agg(p.id), max(coalesce(p.nome_fantasia, p.razao_social))
    INTO v_ids, v_nome
  FROM public.parceiros p
  WHERE regexp_replace(coalesce(p.documento, ''), '\D', '', 'g') = v_doc
    AND (right(regexp_replace(coalesce(p.telefone, ''), '\D', '', 'g'), 10) = v_tel
      OR right(regexp_replace(coalesce(p.telefone2, ''), '\D', '', 'g'), 10) = v_tel);

  IF v_ids IS NULL THEN RETURN NULL; END IF;

  RETURN jsonb_build_object(
    'nome', v_nome,
    'cotacoes', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'token', cf.token_publico, 'numero', c.numero, 'titulo', c.titulo,
        'status_cotacao', c.status, 'status', cf.status,
        'respondido', EXISTS (SELECT 1 FROM public.cotacoes_precos pr
                              WHERE pr.cotacao_id = c.id AND pr.fornecedor_id = cf.fornecedor_id),
        'empresa', (SELECT e.nome FROM public.empresas e WHERE e.id = c.empresa_id),
        'criado_em', c.created_at
      ) ORDER BY c.created_at DESC)
      FROM public.cotacoes_fornecedores cf
      JOIN public.cotacoes c ON c.id = cf.cotacao_id
      WHERE cf.fornecedor_id = ANY (v_ids)
    ), '[]'::jsonb),
    'pedidos', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pc.id, 'numero', pc.numero, 'status', pc.status, 'total', pc.total,
        'condicao_pagamento', pc.condicao_pagamento, 'frete', pc.frete,
        'prazo_entrega_dias', pc.prazo_entrega_dias, 'enviado_em', pc.enviado_em,
        'empresa', (SELECT e.nome FROM public.empresas e WHERE e.id = pc.empresa_id),
        'itens', coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'descricao', coalesce(i.descricao, ''), 'quantidade', pi.quantidade,
            'preco_unitario', pi.preco_unitario, 'total', pi.total))
          FROM public.pedidos_compra_itens pi
          LEFT JOIN public.itens i ON i.id = pi.item_id
          WHERE pi.pedido_id = pc.id
        ), '[]'::jsonb)
      ) ORDER BY pc.created_at DESC)
      FROM public.pedidos_compra pc
      WHERE pc.fornecedor_id = ANY (v_ids) AND pc.status <> 'rascunho'
    ), '[]'::jsonb)
  );
END $$;

GRANT EXECUTE ON FUNCTION public.portal_fornecedor(text, text) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
