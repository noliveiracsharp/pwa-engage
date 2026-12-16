-- Atende.ai — Cotações fase 2: escolha por item e Pedidos de Compra
-- Rode inteiro no SQL Editor.

ALTER TABLE public.cotacoes_itens
  ADD COLUMN IF NOT EXISTS fornecedor_escolhido_id uuid REFERENCES public.parceiros(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.pedidos_compra (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  cotacao_id uuid REFERENCES public.cotacoes(id) ON DELETE SET NULL,
  fornecedor_id uuid NOT NULL REFERENCES public.parceiros(id),
  numero text,
  status text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho', 'enviado', 'recebido', 'cancelado')),
  condicao_pagamento text,
  frete text,
  prazo_entrega_dias int NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0,
  observacao text,
  enviado_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pedidos_compra_empresa_idx ON public.pedidos_compra(empresa_id);
CREATE INDEX IF NOT EXISTS pedidos_compra_cotacao_idx ON public.pedidos_compra(cotacao_id);

CREATE TABLE IF NOT EXISTS public.pedidos_compra_itens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pedido_id uuid NOT NULL REFERENCES public.pedidos_compra(id) ON DELETE CASCADE,
  cotacao_item_id uuid REFERENCES public.cotacoes_itens(id) ON DELETE SET NULL,
  item_id uuid REFERENCES public.itens(id) ON DELETE SET NULL,
  quantidade numeric(14,3) NOT NULL DEFAULT 1,
  preco_unitario numeric(14,2) NOT NULL DEFAULT 0,
  prazo_dias int NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS pedidos_compra_itens_pedido_idx ON public.pedidos_compra_itens(pedido_id);

ALTER TABLE public.pedidos_compra ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pedidos_compra_itens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pedidos_compra_sel ON public.pedidos_compra;
DROP POLICY IF EXISTS pedidos_compra_ins ON public.pedidos_compra;
DROP POLICY IF EXISTS pedidos_compra_upd ON public.pedidos_compra;
DROP POLICY IF EXISTS pedidos_compra_del ON public.pedidos_compra;
CREATE POLICY pedidos_compra_sel ON public.pedidos_compra FOR SELECT TO authenticated
  USING (empresa_id = ANY (public.app_empresas_leitura()) OR empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY pedidos_compra_ins ON public.pedidos_compra FOR INSERT TO authenticated
  WITH CHECK (empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY pedidos_compra_upd ON public.pedidos_compra FOR UPDATE TO authenticated
  USING (empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY pedidos_compra_del ON public.pedidos_compra FOR DELETE TO authenticated
  USING (empresa_id::text = public.app_usuario_empresa_id()::text);

DROP POLICY IF EXISTS pedidos_compra_itens_all ON public.pedidos_compra_itens;
CREATE POLICY pedidos_compra_itens_all ON public.pedidos_compra_itens FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.pedidos_compra p WHERE p.id = pedido_id
                 AND (p.empresa_id = ANY (public.app_empresas_leitura()) OR p.empresa_id::text = public.app_usuario_empresa_id()::text)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.pedidos_compra p WHERE p.id = pedido_id
                 AND p.empresa_id::text = public.app_usuario_empresa_id()::text));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pedidos_compra, public.pedidos_compra_itens TO authenticated;
