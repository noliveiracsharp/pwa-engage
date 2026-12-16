-- Logo para o modo escuro (white label)
ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS logo_escuro text;
NOTIFY pgrst, 'reload schema';
