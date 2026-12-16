-- Central de Ajuda: permite anexar print da tela aos guias cadastrados
alter table if exists public.ajuda_artigos add column if not exists imagem_url text;
notify pgrst, 'reload schema';
