-- AtendeAI · Condomínios · Chaves (Claviculário Online) com controle de prazo
BEGIN;
CREATE TABLE IF NOT EXISTS public.cond_chaves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  codigo text,                         -- número do gancho / etiqueta
  nome text NOT NULL,
  possui_copia boolean NOT NULL DEFAULT false,
  prazo_padrao_minutos integer CHECK (prazo_padrao_minutos IS NULL OR prazo_padrao_minutos > 0),
  ativo boolean NOT NULL DEFAULT true,
  observacoes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (condominio_id, nome)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_chaves TO authenticated;
GRANT ALL ON public.cond_chaves TO service_role;
ALTER TABLE public.cond_chaves ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_chaves_gestao ON public.cond_chaves;
CREATE POLICY cond_chaves_gestao ON public.cond_chaves FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));

CREATE TABLE IF NOT EXISTS public.cond_chaves_movimentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  chave_id uuid NOT NULL REFERENCES public.cond_chaves(id) ON DELETE CASCADE,
  retirada_em timestamptz NOT NULL DEFAULT now(),
  retirada_unidade_id uuid REFERENCES public.cond_unidades(id) ON DELETE SET NULL,
  retirada_nome text NOT NULL,          -- morador ou terceiro (ex.: Zelador)
  prazo_minutos integer,
  previsto_em timestamptz,
  devolvida_em timestamptz,
  devolvida_unidade_id uuid REFERENCES public.cond_unidades(id) ON DELETE SET NULL,
  devolvida_nome text,                  -- pode ser outra pessoa
  observacoes text,
  entregue_por uuid DEFAULT auth.uid(),
  recebido_por uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_chaves_movimentos TO authenticated;
GRANT ALL ON public.cond_chaves_movimentos TO service_role;
ALTER TABLE public.cond_chaves_movimentos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_chaves_mov_gestao ON public.cond_chaves_movimentos;
CREATE POLICY cond_chaves_mov_gestao ON public.cond_chaves_movimentos FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));
-- Uma chave só pode ter uma retirada em aberto por vez.
CREATE UNIQUE INDEX IF NOT EXISTS cond_chaves_mov_aberta ON public.cond_chaves_movimentos(chave_id) WHERE devolvida_em IS NULL;
CREATE INDEX IF NOT EXISTS cond_chaves_mov_idx ON public.cond_chaves_movimentos(condominio_id, retirada_em DESC);

INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Chaves', '/condominios/chaves', 'KeyRound', false, 12, true, p.id
  FROM (SELECT id FROM public.funcoes WHERE path = '/condominios' AND funcoes_pai_id IS NULL LIMIT 1) p
 WHERE NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = '/condominios/chaves');
COMMIT;
NOTIFY pgrst, 'reload schema';
