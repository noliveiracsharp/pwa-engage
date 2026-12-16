-- Atende.ai — Módulo de Controle de Estoque (Kardex)
-- Execute no SQL Editor do Supabase. Pode rodar mais de uma vez.

-- 1) Locais de estoque (almoxarifado, veículo técnico, cliente/comodato...)
CREATE TABLE IF NOT EXISTS public.estoque_locais (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  descricao text NOT NULL,
  tipo text NOT NULL DEFAULT 'Almoxarifado'
    CHECK (tipo IN ('Almoxarifado','Veículo','Cliente / Comodato','Outro')),
  parceiro_id uuid REFERENCES public.parceiros(id) ON DELETE SET NULL,
  status boolean DEFAULT true,
  alterado_por uuid REFERENCES public.usuarios(id),
  dt_criacao timestamptz DEFAULT now()
);

-- 2) Movimentações (livro-razão imutável: só inserção)
CREATE TABLE IF NOT EXISTS public.estoque_movimentacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.itens(id),
  tipo text NOT NULL CHECK (tipo IN (
    'entrada_compra','entrada_avulsa','devolucao','ajuste_entrada',
    'saida_venda','saida_avulsa','perda','ajuste_saida',
    'transferencia','remessa_comodato')),
  local_origem_id uuid REFERENCES public.estoque_locais(id),
  local_destino_id uuid REFERENCES public.estoque_locais(id),
  quantidade numeric(14,3) NOT NULL CHECK (quantidade > 0),
  custo_unitario numeric(14,2),
  documento text,
  observacoes text,
  alterado_por uuid REFERENCES public.usuarios(id),
  dt_movimento timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT estoque_mov_locais CHECK (local_origem_id IS NOT NULL OR local_destino_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS estoque_mov_empresa_idx ON public.estoque_movimentacoes (empresa_id, dt_movimento DESC);
CREATE INDEX IF NOT EXISTS estoque_mov_item_idx ON public.estoque_movimentacoes (item_id);

-- 3) Parâmetros de estoque no cadastro de itens
ALTER TABLE public.itens
  ADD COLUMN IF NOT EXISTS controla_estoque boolean DEFAULT true,
  ADD COLUMN IF NOT EXISTS estoque_minimo numeric(14,3) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS estoque_maximo numeric(14,3);

-- 4) Saldo por item e local (consulta/relatórios)
CREATE OR REPLACE VIEW public.vw_estoque_saldos WITH (security_invoker = true) AS
SELECT empresa_id, item_id, local_id, SUM(qtd) AS saldo
FROM (
  SELECT empresa_id, item_id, local_destino_id AS local_id, quantidade AS qtd
    FROM public.estoque_movimentacoes WHERE local_destino_id IS NOT NULL
  UNION ALL
  SELECT empresa_id, item_id, local_origem_id, -quantidade
    FROM public.estoque_movimentacoes WHERE local_origem_id IS NOT NULL
) m
GROUP BY empresa_id, item_id, local_id;

-- 5) Permissões e isolamento por empresa
GRANT SELECT, INSERT, UPDATE, DELETE ON public.estoque_locais TO authenticated;
GRANT SELECT, INSERT ON public.estoque_movimentacoes TO authenticated;
GRANT SELECT ON public.vw_estoque_saldos TO authenticated;
GRANT ALL ON public.estoque_locais, public.estoque_movimentacoes TO service_role;

ALTER TABLE public.estoque_locais ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.estoque_movimentacoes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS estoque_locais_empresa ON public.estoque_locais;
CREATE POLICY estoque_locais_empresa ON public.estoque_locais FOR ALL TO authenticated
  USING (public.app_is_master() OR empresa_id::text = public.app_usuario_empresa_id()::text)
  WITH CHECK (public.app_is_master() OR empresa_id::text = public.app_usuario_empresa_id()::text);

DROP POLICY IF EXISTS estoque_mov_select ON public.estoque_movimentacoes;
CREATE POLICY estoque_mov_select ON public.estoque_movimentacoes FOR SELECT TO authenticated
  USING (public.app_is_master() OR empresa_id::text = public.app_usuario_empresa_id()::text);
DROP POLICY IF EXISTS estoque_mov_insert ON public.estoque_movimentacoes;
CREATE POLICY estoque_mov_insert ON public.estoque_movimentacoes FOR INSERT TO authenticated
  WITH CHECK (public.app_is_master() OR empresa_id::text = public.app_usuario_empresa_id()::text);
-- Sem UPDATE/DELETE: correções são feitas com lançamentos de ajuste.

NOTIFY pgrst, 'reload schema';

-- 6) Menu: cadastre em Funções uma função "Estoque" com caminho /estoque
--    e marque as permissões (ler/criar/alterar/excluir) nos perfis desejados.
