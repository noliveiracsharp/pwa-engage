-- Idioma preferido de cada usuário (pt-BR, en-US, es-ES)
ALTER TABLE public.usuarios ADD COLUMN IF NOT EXISTS idioma text DEFAULT 'pt-BR';
ALTER TABLE public.usuarios DROP CONSTRAINT IF EXISTS usuarios_idioma_chk;
ALTER TABLE public.usuarios ADD CONSTRAINT usuarios_idioma_chk CHECK (idioma IS NULL OR idioma IN ('pt-BR','en-US','es-ES'));
NOTIFY pgrst, 'reload schema';
