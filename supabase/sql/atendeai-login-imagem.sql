-- Imagem própria da tela de login (white label). Idempotente.
ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS login_imagem text;

DROP FUNCTION IF EXISTS public.empresa_marca_publica(text);
CREATE FUNCTION public.empresa_marca_publica(p_slug text)
RETURNS TABLE (nome text, titulo text, logo text, logo_escuro text, favicon text,
               cor_primaria_claro text, cor_primaria_escuro text, login_imagem text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT e.nome::text, e.titulo::text, e.logo::text, e.logo_escuro::text, e.favicon::text,
         e.cor_primaria_claro::text, e.cor_primaria_escuro::text, e.login_imagem::text
  FROM public.empresas e
  WHERE e.slug IS NOT NULL AND lower(e.slug) = lower(trim(p_slug))
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.empresa_marca_publica(text) FROM public;
GRANT EXECUTE ON FUNCTION public.empresa_marca_publica(text) TO anon, authenticated;
