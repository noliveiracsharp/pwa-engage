-- Templates de campos personalizados (geral, ofertas, pessoas, atendimento)
ALTER TABLE public.empresas_camposperson ADD COLUMN IF NOT EXISTS template text NOT NULL DEFAULT 'geral';

-- Valores dos campos personalizados das Ofertas
CREATE TABLE IF NOT EXISTS public.orcamentos_camposperson (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  orcamento_id uuid NOT NULL REFERENCES public.orcamentos(id) ON DELETE CASCADE,
  chave text NOT NULL,
  valor text,
  ordem integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (orcamento_id, chave)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.orcamentos_camposperson TO authenticated;
ALTER TABLE public.orcamentos_camposperson ENABLE ROW LEVEL SECURITY;

-- Acesso segue o acesso à própria Oferta (RLS de orcamentos)
DROP POLICY IF EXISTS orcamentos_camposperson_acesso ON public.orcamentos_camposperson;
CREATE POLICY orcamentos_camposperson_acesso ON public.orcamentos_camposperson
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.orcamentos o WHERE o.id = orcamento_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.orcamentos o WHERE o.id = orcamento_id));

-- Transcrição de áudios do atendimento
DO $$ BEGIN
  IF to_regclass('public.atendimentos_mensagem') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS transcricao text';
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
