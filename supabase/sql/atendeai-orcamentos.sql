-- ============================================================
-- Atende.ai — Módulo de Orçamentos
-- Rode este script no SQL Editor do seu Supabase (pode rodar mais de uma vez).
-- Cria as tabelas orcamentos e orcamento_itens, a numeração automática
-- "#ano-sequência" (ex.: #2026-0001), permissões (RLS) e Realtime.
-- ============================================================

-- --------------------------------------------------
-- 1. Tabela orcamentos (cabeçalho)
-- --------------------------------------------------
CREATE TABLE IF NOT EXISTS public.orcamentos (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id         uuid REFERENCES public.empresas(id),
  -- Numeração automática (preenchida pelo gatilho abaixo)
  numero             text,
  ano                integer,
  sequencia          integer,
  situacao           text NOT NULL DEFAULT 'Em andamento'
                     CHECK (situacao IN ('Em andamento', 'Aprovado', 'Reprovado')),
  dt_orcamento       date NOT NULL DEFAULT CURRENT_DATE,
  validade_orcamento date,
  parceiro_id        uuid REFERENCES public.parceiros(id),      -- cliente
  usuario_id         uuid REFERENCES public.usuarios(id),       -- vendedor
  descricao          text,
  -- Valores comerciais
  total_itens        numeric(14,2) NOT NULL DEFAULT 0,
  desconto_tipo      text NOT NULL DEFAULT 'valor' CHECK (desconto_tipo IN ('valor', 'percentual')),
  desconto           numeric(14,2) NOT NULL DEFAULT 0,          -- valor digitado (R$ ou %)
  desconto_valor     numeric(14,2) NOT NULL DEFAULT 0,          -- desconto convertido em R$
  frete              numeric(14,2) NOT NULL DEFAULT 0,
  valores_adicionais numeric(14,2) NOT NULL DEFAULT 0,
  total_liquido      numeric(14,2) NOT NULL DEFAULT 0,          -- itens − desconto + frete + adicionais
  -- Memória de cálculo consolidada (uso interno)
  total_custo        numeric(14,2) NOT NULL DEFAULT 0,
  total_imposto      numeric(14,2) NOT NULL DEFAULT 0,
  total_lucro        numeric(14,2) NOT NULL DEFAULT 0,          -- Σ lucro das linhas − desconto
  margem_pct         numeric(7,2)  NOT NULL DEFAULT 0,
  -- Controle
  dt_criacao         timestamptz NOT NULL DEFAULT now(),
  dt_alteracao       timestamptz NOT NULL DEFAULT now(),
  alterado_por       uuid REFERENCES public.usuarios(id),
  CONSTRAINT orcamentos_numero_unico UNIQUE (empresa_id, ano, sequencia)
);

CREATE INDEX IF NOT EXISTS orcamentos_empresa_idx   ON public.orcamentos (empresa_id);
CREATE INDEX IF NOT EXISTS orcamentos_parceiro_idx  ON public.orcamentos (parceiro_id);
CREATE INDEX IF NOT EXISTS orcamentos_usuario_idx   ON public.orcamentos (usuario_id);
CREATE INDEX IF NOT EXISTS orcamentos_situacao_idx  ON public.orcamentos (situacao);
CREATE INDEX IF NOT EXISTS orcamentos_dt_idx        ON public.orcamentos (dt_orcamento DESC);

-- Observações da nota fiscal, forma de pagamento e parcelamento
-- (rodar mesmo se a tabela já existia — não apaga nada)
ALTER TABLE public.orcamentos
  ADD COLUMN IF NOT EXISTS obs_nota_fiscal     text,
  ADD COLUMN IF NOT EXISTS forma_pagamento     text,
  ADD COLUMN IF NOT EXISTS forma_pagamento_obs text,
  ADD COLUMN IF NOT EXISTS qtd_parcelas        integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS tem_juros           boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS coeficiente_juros   numeric(10,6) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS parcelas            jsonb NOT NULL DEFAULT '[]'::jsonb;


-- --------------------------------------------------
-- 2. Tabela orcamento_itens (linhas)
-- --------------------------------------------------
CREATE TABLE IF NOT EXISTS public.orcamento_itens (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  orcamento_id       uuid NOT NULL REFERENCES public.orcamentos(id) ON DELETE CASCADE,
  ordem              integer NOT NULL DEFAULT 1,
  item_id            uuid REFERENCES public.itens(id),
  detalhe            text,
  quantidade         numeric(14,3) NOT NULL DEFAULT 1,
  unidade_medida_id  uuid REFERENCES public.unidade_medida(id),
  valor_unitario     numeric(14,2) NOT NULL DEFAULT 0,          -- preço de venda praticado
  total_linha        numeric(14,2) NOT NULL DEFAULT 0,          -- quantidade × valor_unitario
  -- Memória de cálculo (cópia do item no momento do orçamento)
  preco_custo        numeric(14,2) NOT NULL DEFAULT 0,          -- custo unitário
  imposto_pct        numeric(7,2)  NOT NULL DEFAULT 0,          -- % de imposto do item
  imposto_valor      numeric(14,2) NOT NULL DEFAULT 0,          -- total_linha × imposto_pct / 100
  custo_total        numeric(14,2) NOT NULL DEFAULT 0,          -- quantidade × preco_custo
  lucro              numeric(14,2) NOT NULL DEFAULT 0,          -- total_linha − custo_total − imposto_valor
  margem_pct         numeric(7,2)  NOT NULL DEFAULT 0,          -- lucro / total_linha × 100
  dt_criacao         timestamptz NOT NULL DEFAULT now(),
  alterado_por       uuid REFERENCES public.usuarios(id)
);

CREATE INDEX IF NOT EXISTS orcamento_itens_orcamento_idx ON public.orcamento_itens (orcamento_id, ordem);
CREATE INDEX IF NOT EXISTS orcamento_itens_item_idx      ON public.orcamento_itens (item_id);

-- --------------------------------------------------
-- 3. Numeração automática: "#" + ano + "-" + sequência (0001, 0002…)
--    Sequência independente por empresa e por ano.
-- --------------------------------------------------
CREATE OR REPLACE FUNCTION public.orcamentos_gerar_numero()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ano integer;
  v_seq integer;
BEGIN
  -- Já veio numerado (ex.: importação) → mantém.
  IF NEW.numero IS NOT NULL AND NEW.numero <> '' AND NEW.ano IS NOT NULL AND NEW.sequencia IS NOT NULL THEN
    RETURN NEW;
  END IF;

  v_ano := EXTRACT(YEAR FROM COALESCE(NEW.dt_orcamento, CURRENT_DATE))::integer;

  -- Trava por empresa/ano para dois usuários não pegarem o mesmo número.
  PERFORM pg_advisory_xact_lock(hashtext('orcamentos:' || COALESCE(NEW.empresa_id::text, '') || ':' || v_ano::text));

  SELECT COALESCE(MAX(o.sequencia), 0) + 1
    INTO v_seq
    FROM public.orcamentos o
   WHERE o.ano = v_ano
     AND o.empresa_id IS NOT DISTINCT FROM NEW.empresa_id;

  NEW.ano       := v_ano;
  NEW.sequencia := v_seq;
  NEW.numero    := '#' || v_ano::text || '-' || lpad(v_seq::text, 4, '0');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orcamentos_numero ON public.orcamentos;
CREATE TRIGGER trg_orcamentos_numero
  BEFORE INSERT ON public.orcamentos
  FOR EACH ROW EXECUTE FUNCTION public.orcamentos_gerar_numero();

-- --------------------------------------------------
-- 4. dt_alteracao automática
-- --------------------------------------------------
CREATE OR REPLACE FUNCTION public.orcamentos_set_dt_alteracao()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.dt_alteracao := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orcamentos_dt_alteracao ON public.orcamentos;
CREATE TRIGGER trg_orcamentos_dt_alteracao
  BEFORE UPDATE ON public.orcamentos
  FOR EACH ROW EXECUTE FUNCTION public.orcamentos_set_dt_alteracao();

-- --------------------------------------------------
-- 5. Permissões (GRANT + RLS "auth_all") e Realtime — idempotente
-- --------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['orcamentos', 'orcamento_itens'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "auth_all" ON public.%I', t);
    EXECUTE format('CREATE POLICY "auth_all" ON public.%I FOR ALL TO authenticated USING (true) WITH CHECK (true)', t);
    EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', t);
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;

-- --------------------------------------------------
-- 6. Menu: função /orcamentos (libere depois ao perfil na tela Funções)
-- --------------------------------------------------
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status)
SELECT 'Orçamentos', '/orcamentos', 'file-text', true,
       COALESCE((SELECT MAX(ordem) FROM public.funcoes WHERE funcoes_pai_id IS NULL), 0) + 1,
       true
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/orcamentos');
