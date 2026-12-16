-- Avisos & Comunicados: anexo (imagem, vídeo MP4 ou PDF) por aviso.
ALTER TABLE public.cond_avisos
  ADD COLUMN IF NOT EXISTS midia_url  text,
  ADD COLUMN IF NOT EXISTS midia_tipo text CHECK (midia_tipo IS NULL OR midia_tipo IN ('imagem','video','documento')),
  ADD COLUMN IF NOT EXISTS midia_nome text;
NOTIFY pgrst, 'reload schema';
