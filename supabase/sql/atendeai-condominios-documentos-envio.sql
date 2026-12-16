-- Liga avisos aos documentos: permite enviar/agendar documentos e ver quem abriu.
ALTER TABLE public.cond_avisos ADD COLUMN IF NOT EXISTS documento_id uuid REFERENCES public.cond_documentos(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS cond_avisos_documento_idx ON public.cond_avisos(documento_id) WHERE documento_id IS NOT NULL;
