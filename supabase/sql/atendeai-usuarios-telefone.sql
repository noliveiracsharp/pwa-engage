-- Atende.ai — Telefone/WhatsApp no cadastro de Usuários
ALTER TABLE public.usuarios ADD COLUMN IF NOT EXISTS telefone text;
NOTIFY pgrst, 'reload schema';
