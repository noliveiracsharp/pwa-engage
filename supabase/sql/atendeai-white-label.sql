-- White label por empresa
ALTER TABLE public.empresas
  ADD COLUMN IF NOT EXISTS site_url text,
  ADD COLUMN IF NOT EXISTS cor_primaria_claro text,
  ADD COLUMN IF NOT EXISTS cor_primaria_escuro text,
  ADD COLUMN IF NOT EXISTS favicon text;

NOTIFY pgrst, 'reload schema';
