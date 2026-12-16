ALTER TABLE public.empresas_camposperson ADD COLUMN IF NOT EXISTS label text;
ALTER TABLE public.empresas_camposperson ADD COLUMN IF NOT EXISTS ordem integer NOT NULL DEFAULT 0;
UPDATE public.empresas_camposperson SET label = chave WHERE label IS NULL OR label = '';
UPDATE public.empresas_camposperson SET tipo = 'texto' WHERE tipo IS NULL OR tipo NOT IN ('texto','select','checkbox','radio');
NOTIFY pgrst, 'reload schema';
