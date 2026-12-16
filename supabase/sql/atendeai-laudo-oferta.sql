-- Vínculo Inspeção Técnica -> Oferta (envio ao Comercial)
ALTER TABLE public.orcamentos
  ADD COLUMN IF NOT EXISTS laudo_id uuid REFERENCES public.laudos_tecnicos(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_orcamentos_laudo_id ON public.orcamentos(laudo_id);
NOTIFY pgrst, 'reload schema';
