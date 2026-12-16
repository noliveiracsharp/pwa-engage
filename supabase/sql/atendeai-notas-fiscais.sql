-- Atende.ai — Módulo Notas Fiscais (NF-e de produtos e NFS-e de serviços)
-- Rode inteiro no SQL Editor (pode rodar mais de uma vez).
-- Depende de: atendeai-regua-cobranca.sql (cobranca_minha_empresa, cobranca_regua, cobranca_segredos).
BEGIN;

CREATE TABLE IF NOT EXISTS public.notas_fiscais (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  tipo text NOT NULL CHECK (tipo IN ('nfe', 'nfse')),
  status text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho', 'processando', 'autorizada', 'erro', 'cancelada')),
  parceiro_id uuid REFERENCES public.parceiros(id) ON DELETE SET NULL,
  orcamento_id uuid REFERENCES public.orcamentos(id) ON DELETE SET NULL,
  titulo_id uuid REFERENCES public.financeiro_titulos(id) ON DELETE SET NULL,
  valor numeric(14,2) NOT NULL DEFAULT 0,
  itens jsonb NOT NULL DEFAULT '[]'::jsonb,
  natureza_operacao text NOT NULL DEFAULT 'Venda de mercadoria',
  discriminacao text,
  observacoes text,
  ref text UNIQUE,
  numero text,
  serie text,
  chave text,
  pdf_url text,
  xml_url text,
  erro text,
  emitida_em timestamptz,
  cancelada_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notas_fiscais_empresa_idx ON public.notas_fiscais(empresa_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notas_fiscais_orc_idx ON public.notas_fiscais(orcamento_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notas_fiscais TO authenticated;
GRANT ALL ON public.notas_fiscais TO service_role;
ALTER TABLE public.notas_fiscais ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notas_fiscais_empresa ON public.notas_fiscais;
CREATE POLICY notas_fiscais_empresa ON public.notas_fiscais FOR ALL TO authenticated
  USING (empresa_id = public.cobranca_minha_empresa())
  WITH CHECK (empresa_id = public.cobranca_minha_empresa());

-- Dados de NF-e da empresa (regime e inscrição estadual) junto da config fiscal existente
ALTER TABLE public.cobranca_regua ADD COLUMN IF NOT EXISTS nfe_config jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Menu "Notas Fiscais" dentro de Financeiro; libera aos perfis que já acessam /financeiro
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Notas Fiscais', '/notas_fiscais', 'receipt', true, 5, true,
       (SELECT id FROM public.funcoes WHERE path = '/financeiro' LIMIT 1)
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/notas_fiscais');

INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
SELECT m.perfil_id, f.id, m.can_read, m.can_create, m.can_update, m.can_delete
FROM public.menu m
JOIN public.funcoes p ON p.id = m.funcoes_id AND p.path = '/financeiro'
CROSS JOIN (SELECT id FROM public.funcoes WHERE path = '/notas_fiscais') f
WHERE m.can_read = true
  AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = f.id);

COMMIT;
