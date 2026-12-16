ALTER TABLE public.pessoas ADD COLUMN IF NOT EXISTS parceiro_id bigint REFERENCES public.parceiros(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS pessoas_parceiro_id_idx ON public.pessoas(parceiro_id);
NOTIFY pgrst, 'reload schema';
