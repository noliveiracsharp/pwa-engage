-- ============================================================================
-- Atende.ai — Revisões de Cotação + Banners de upsell nos e-mails
-- Rode no SQL Editor. Seguro para rodar mais de uma vez.
-- Depende de: atendeai-regua-cobranca.sql (função cobranca_minha_empresa).
-- ============================================================================

-- 1) Revisões congeladas da cotação (Rev. 1, Rev. 2...) -----------------------
ALTER TABLE public.cotacoes ADD COLUMN IF NOT EXISTS versao integer NOT NULL DEFAULT 0;
ALTER TABLE public.cotacoes ADD COLUMN IF NOT EXISTS responsavel_nome text;
ALTER TABLE public.cotacoes ADD COLUMN IF NOT EXISTS responsavel_telefone text;

CREATE TABLE IF NOT EXISTS public.cotacoes_versoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid REFERENCES public.empresas(id) ON DELETE CASCADE,
  cotacao_id uuid NOT NULL REFERENCES public.cotacoes(id) ON DELETE CASCADE,
  versao integer NOT NULL,
  motivo text,
  snapshot jsonb NOT NULL,
  criado_por uuid DEFAULT auth.uid(),
  criado_por_nome text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cotacao_id, versao)
);

GRANT SELECT, INSERT ON public.cotacoes_versoes TO authenticated;
GRANT ALL ON public.cotacoes_versoes TO service_role;

-- empresa_id sempre herdado da cotação (nunca do navegador).
CREATE OR REPLACE FUNCTION public.cotacoes_versoes_empresa() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  SELECT c.empresa_id INTO NEW.empresa_id FROM public.cotacoes c WHERE c.id = NEW.cotacao_id;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_cotacoes_versoes_empresa ON public.cotacoes_versoes;
CREATE TRIGGER trg_cotacoes_versoes_empresa BEFORE INSERT ON public.cotacoes_versoes
  FOR EACH ROW EXECUTE FUNCTION public.cotacoes_versoes_empresa();

ALTER TABLE public.cotacoes_versoes ENABLE ROW LEVEL SECURITY;
-- Só vê/cria revisões de cotações que o usuário já enxerga (RLS de cotacoes).
DROP POLICY IF EXISTS cotacoes_versoes_select ON public.cotacoes_versoes;
CREATE POLICY cotacoes_versoes_select ON public.cotacoes_versoes FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.cotacoes c WHERE c.id = cotacao_id));
DROP POLICY IF EXISTS cotacoes_versoes_insert ON public.cotacoes_versoes;
CREATE POLICY cotacoes_versoes_insert ON public.cotacoes_versoes FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.cotacoes c WHERE c.id = cotacao_id));
-- Revisões congeladas não podem ser alteradas nem apagadas (sem policy de UPDATE/DELETE).

CREATE INDEX IF NOT EXISTS cotacoes_versoes_cot_idx ON public.cotacoes_versoes (cotacao_id, versao DESC);

-- 2) Banners de upsell nos e-mails ---------------------------------------------
CREATE TABLE IF NOT EXISTS public.email_banners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nome text NOT NULL,
  titulo text NOT NULL,
  descricao text,
  imagem_url text,
  texto_botao text,
  url_destino text NOT NULL,
  cor_fundo text,
  tipo text NOT NULL DEFAULT 'todos' CHECK (tipo IN ('todos','cobranca','oferta')),
  prioridade integer NOT NULL DEFAULT 0,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_banners TO authenticated;
GRANT ALL ON public.email_banners TO service_role;

ALTER TABLE public.email_banners ENABLE ROW LEVEL SECURITY;
-- Cada empresa só enxerga e edita os próprios banners.
DROP POLICY IF EXISTS email_banners_empresa ON public.email_banners;
CREATE POLICY email_banners_empresa ON public.email_banners FOR ALL TO authenticated
  USING (empresa_id = public.cobranca_minha_empresa())
  WITH CHECK (empresa_id = public.cobranca_minha_empresa());

CREATE INDEX IF NOT EXISTS email_banners_empresa_idx ON public.email_banners (empresa_id, ativo, prioridade);
