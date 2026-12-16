-- Atende.ai — Módulo Financeiro (Contas a Receber / Contas a Pagar)
BEGIN;

CREATE TABLE IF NOT EXISTS public.financeiro_titulos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  tipo text NOT NULL CHECK (tipo IN ('receber', 'pagar')),
  descricao text NOT NULL,
  categoria text,
  parceiro_id uuid REFERENCES public.parceiros(id) ON DELETE SET NULL,
  vencimento date NOT NULL,
  valor numeric(14,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'pago', 'cancelado')),
  pago_em date,
  valor_pago numeric(14,2),
  juros numeric(14,2) NOT NULL DEFAULT 0,
  desconto numeric(14,2) NOT NULL DEFAULT 0,
  forma_pagamento text,
  comprovante text,
  observacao text,
  origem_tipo text NOT NULL DEFAULT 'manual' CHECK (origem_tipo IN ('manual', 'oferta', 'pedido', 'despesa', 'comissao')),
  origem_id uuid,
  parcela_n int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS fin_titulos_empresa_venc_idx ON public.financeiro_titulos(empresa_id, tipo, vencimento);
CREATE INDEX IF NOT EXISTS fin_titulos_origem_idx ON public.financeiro_titulos(origem_tipo, origem_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.financeiro_titulos TO authenticated;
GRANT ALL ON public.financeiro_titulos TO service_role;

ALTER TABLE public.financeiro_titulos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fin_titulos_sel ON public.financeiro_titulos;
DROP POLICY IF EXISTS fin_titulos_ins ON public.financeiro_titulos;
DROP POLICY IF EXISTS fin_titulos_upd ON public.financeiro_titulos;
DROP POLICY IF EXISTS fin_titulos_del ON public.financeiro_titulos;
CREATE POLICY fin_titulos_sel ON public.financeiro_titulos FOR SELECT TO authenticated
  USING (empresa_id = ANY (public.app_empresas_leitura()) OR empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY fin_titulos_ins ON public.financeiro_titulos FOR INSERT TO authenticated
  WITH CHECK (empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY fin_titulos_upd ON public.financeiro_titulos FOR UPDATE TO authenticated
  USING (empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY fin_titulos_del ON public.financeiro_titulos FOR DELETE TO authenticated
  USING (empresa_id::text = public.app_usuario_empresa_id()::text);

-- Menu "Financeiro" (raiz). Libera acesso total aos perfis que já gerenciam /orcamentos com exclusão (Master/Admin).
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Financeiro', '/financeiro', 'wallet', true, 50, true, NULL
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/financeiro');

INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
SELECT m.perfil_id, f.id, true, true, true, true
FROM public.menu m
JOIN public.funcoes p ON p.id = m.funcoes_id AND p.path = '/orcamentos'
CROSS JOIN (SELECT id FROM public.funcoes WHERE path = '/financeiro') f
WHERE m.can_delete = true
  AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = f.id);

COMMIT;
NOTIFY pgrst, 'reload schema';
