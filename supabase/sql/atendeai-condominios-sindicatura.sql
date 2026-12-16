-- Sindicatura do condomínio: síndico morador ou síndico profissional (empresa PJ cadastrada em Parceiros).
-- A carteira unificada de uma empresa de sindicatura = todas as linhas com o mesmo empresa_id.
CREATE TABLE IF NOT EXISTS public.cond_sindicatura (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL UNIQUE,
  modalidade text NOT NULL CHECK (modalidade IN ('morador','profissional')),
  empresa_id uuid,               -- parceiro com classificação Sindicatura Profissional
  cond_unidade_id uuid REFERENCES public.cond_unidades(id) ON DELETE SET NULL,
  usuario_id uuid,               -- pessoa (usuarios) quando já cadastrada
  sindico_nome text NOT NULL,
  sindico_email text,
  sindico_celular text,
  inicio date,
  fim date,
  honorarios numeric(14,2),
  observacoes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cond_sindicatura_vinculo_chk CHECK (
    (modalidade = 'morador' AND cond_unidade_id IS NOT NULL) OR
    (modalidade = 'profissional' AND empresa_id IS NOT NULL)),
  CONSTRAINT cond_sindicatura_mandato_chk CHECK (fim IS NULL OR inicio IS NULL OR fim >= inicio)
);
CREATE INDEX IF NOT EXISTS cond_sindicatura_empresa_idx ON public.cond_sindicatura(empresa_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_sindicatura TO authenticated;
GRANT ALL ON public.cond_sindicatura TO service_role;
ALTER TABLE public.cond_sindicatura ENABLE ROW LEVEL SECURITY;

-- Mesmo critério de cond_equipe: Master ou condomínios visíveis ao usuário.
DROP POLICY IF EXISTS cond_sindicatura_rw ON public.cond_sindicatura;
CREATE POLICY cond_sindicatura_rw ON public.cond_sindicatura FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));

NOTIFY pgrst, 'reload schema';
