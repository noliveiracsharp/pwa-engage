-- Atende.ai — Condomínios: Estoque & Insumos (dentro de Manutenções & Patrimônio)
-- Rode no SQL Editor DEPOIS de atendeai-condominios-manutencoes.sql. Pode rodar mais de uma vez.

CREATE TABLE IF NOT EXISTS public.cond_estoque_itens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nome text NOT NULL,
  categoria text NOT NULL DEFAULT 'outros',
  unidade text NOT NULL DEFAULT 'un',
  estoque_minimo numeric(14,3) NOT NULL DEFAULT 0,
  custo_unitario numeric(14,2),
  codigo text,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cond_estoque_itens_cond_idx ON public.cond_estoque_itens (condominio_id);

CREATE TABLE IF NOT EXISTS public.cond_estoque_locais (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nome text NOT NULL,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cond_estoque_locais_cond_idx ON public.cond_estoque_locais (condominio_id);

-- Livro-razão (Kardex): só inserção; correções por lançamento de ajuste.
CREATE TABLE IF NOT EXISTS public.cond_estoque_movimentacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.cond_estoque_itens(id) ON DELETE CASCADE,
  tipo text NOT NULL CHECK (tipo IN ('entrada_compra','entrada_avulsa','devolucao','ajuste_entrada','saida_avulsa','saida_os','perda','ajuste_saida','transferencia')),
  local_origem_id uuid REFERENCES public.cond_estoque_locais(id),
  local_destino_id uuid REFERENCES public.cond_estoque_locais(id),
  quantidade numeric(14,3) NOT NULL CHECK (quantidade > 0),
  custo_unitario numeric(14,2),
  os_id uuid REFERENCES public.manutencao_os(id) ON DELETE SET NULL,
  documento text,
  responsavel text,
  observacoes text,
  usuario_id uuid DEFAULT auth.uid(),
  dt_movimento timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cond_estoque_mov_locais CHECK (local_origem_id IS NOT NULL OR local_destino_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS cond_estoque_mov_cond_idx ON public.cond_estoque_movimentacoes (condominio_id, dt_movimento DESC);
CREATE INDEX IF NOT EXISTS cond_estoque_mov_os_idx ON public.cond_estoque_movimentacoes (os_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_estoque_itens, public.cond_estoque_locais TO authenticated;
GRANT SELECT, INSERT ON public.cond_estoque_movimentacoes TO authenticated;
GRANT ALL ON public.cond_estoque_itens, public.cond_estoque_locais, public.cond_estoque_movimentacoes TO service_role;

ALTER TABLE public.cond_estoque_itens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cond_estoque_locais ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cond_estoque_movimentacoes ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cond_estoque_itens','cond_estoque_locais'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %1$s_gestao ON public.%1$s', t);
    EXECUTE format('CREATE POLICY %1$s_gestao ON public.%1$s FOR ALL TO authenticated
      USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
      WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))', t);
  END LOOP;
END $$;

DROP POLICY IF EXISTS cond_estoque_mov_select ON public.cond_estoque_movimentacoes;
CREATE POLICY cond_estoque_mov_select ON public.cond_estoque_movimentacoes FOR SELECT TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));
DROP POLICY IF EXISTS cond_estoque_mov_insert ON public.cond_estoque_movimentacoes;
CREATE POLICY cond_estoque_mov_insert ON public.cond_estoque_movimentacoes FOR INSERT TO authenticated
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));

-- Impede saída maior que o saldo do local (protege contra cliques simultâneos).
CREATE OR REPLACE FUNCTION public.cond_estoque_validar_saldo() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE saldo numeric;
BEGIN
  IF NEW.local_origem_id IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(NEW.item_id::text || NEW.local_origem_id::text));
  SELECT COALESCE(SUM(CASE WHEN local_destino_id = NEW.local_origem_id THEN quantidade ELSE 0 END), 0)
       - COALESCE(SUM(CASE WHEN local_origem_id = NEW.local_origem_id THEN quantidade ELSE 0 END), 0)
    INTO saldo FROM public.cond_estoque_movimentacoes WHERE item_id = NEW.item_id;
  IF saldo < NEW.quantidade THEN
    RAISE EXCEPTION 'Saldo insuficiente no local (disponível: %).', saldo;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cond_estoque_validar_saldo ON public.cond_estoque_movimentacoes;
CREATE TRIGGER cond_estoque_validar_saldo BEFORE INSERT ON public.cond_estoque_movimentacoes
  FOR EACH ROW EXECUTE FUNCTION public.cond_estoque_validar_saldo();

NOTIFY pgrst, 'reload schema';
