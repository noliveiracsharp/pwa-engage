-- ============================================================================
-- Atende.ai — Versionamento de Ofertas (revisões congeladas Rev. 1, Rev. 2...)
-- Rode no SQL Editor. Seguro para rodar mais de uma vez.
-- ============================================================================

ALTER TABLE public.orcamentos ADD COLUMN IF NOT EXISTS versao_atual integer NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS public.orcamento_versoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  orcamento_id uuid NOT NULL REFERENCES public.orcamentos(id) ON DELETE CASCADE,
  versao integer NOT NULL,
  motivo text,
  snapshot jsonb NOT NULL,
  total_liquido numeric NOT NULL DEFAULT 0,
  total_recorrente numeric NOT NULL DEFAULT 0,
  margem_pct numeric NOT NULL DEFAULT 0,
  qtd_itens integer NOT NULL DEFAULT 0,
  criado_por uuid DEFAULT auth.uid(),
  criado_por_nome text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (orcamento_id, versao)
);

GRANT SELECT, INSERT ON public.orcamento_versoes TO authenticated;
GRANT ALL ON public.orcamento_versoes TO service_role;

ALTER TABLE public.orcamento_versoes ENABLE ROW LEVEL SECURITY;

-- Isolamento: só enxerga/cria revisões de Ofertas que o usuário já pode ver (RLS de orcamentos).
DROP POLICY IF EXISTS orcamento_versoes_select ON public.orcamento_versoes;
CREATE POLICY orcamento_versoes_select ON public.orcamento_versoes FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.orcamentos o WHERE o.id = orcamento_id AND o.empresa_id = orcamento_versoes.empresa_id));
DROP POLICY IF EXISTS orcamento_versoes_insert ON public.orcamento_versoes;
CREATE POLICY orcamento_versoes_insert ON public.orcamento_versoes FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.orcamentos o WHERE o.id = orcamento_id AND o.empresa_id = orcamento_versoes.empresa_id));
-- Revisões congeladas não podem ser alteradas nem apagadas (sem policy de UPDATE/DELETE).

CREATE INDEX IF NOT EXISTS orcamento_versoes_orc_idx ON public.orcamento_versoes (orcamento_id, versao DESC);

-- Congela a revisão atual e abre a próxima. Roda como o usuário (RLS vale).
CREATE OR REPLACE FUNCTION public.oferta_nova_versao(_orc uuid, _motivo text DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  o public.orcamentos;
  v_itens jsonb;
  v_nome text;
BEGIN
  SELECT * INTO o FROM public.orcamentos WHERE id = _orc FOR UPDATE;
  IF o.id IS NULL THEN RAISE EXCEPTION 'Oferta não encontrada.'; END IF;
  IF o.assinado_em IS NOT NULL THEN RAISE EXCEPTION 'Oferta já assinada: não é possível abrir nova revisão.'; END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(i) ORDER BY i.ordem), '[]'::jsonb) INTO v_itens
  FROM public.orcamento_itens i WHERE i.orcamento_id = _orc;
  SELECT nome INTO v_nome FROM public.usuarios WHERE id = auth.uid();

  INSERT INTO public.orcamento_versoes (empresa_id, orcamento_id, versao, motivo, snapshot,
    total_liquido, total_recorrente, margem_pct, qtd_itens, criado_por_nome)
  VALUES (o.empresa_id, o.id, o.versao_atual, NULLIF(trim(coalesce(_motivo,'')), ''),
    jsonb_build_object('orcamento', to_jsonb(o), 'itens', v_itens),
    COALESCE(o.total_liquido,0), COALESCE(o.total_recorrente,0), COALESCE(o.margem_pct,0),
    jsonb_array_length(v_itens), v_nome)
  ON CONFLICT (orcamento_id, versao) DO NOTHING;

  UPDATE public.orcamentos SET versao_atual = o.versao_atual + 1 WHERE id = _orc;

  INSERT INTO public.orcamento_interacoes (orcamento_id, empresa_id, tipo, descricao)
  VALUES (o.id, o.empresa_id, 'sistema',
    'Rev. ' || o.versao_atual || ' congelada; aberta a Rev. ' || (o.versao_atual + 1)
    || COALESCE(' — ' || NULLIF(trim(coalesce(_motivo,'')), ''), ''));

  RETURN o.versao_atual + 1;
END;
$$;

GRANT EXECUTE ON FUNCTION public.oferta_nova_versao(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
