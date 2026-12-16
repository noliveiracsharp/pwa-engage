-- Atende.ai — endereço exclusivo da empresa (atendeai.co/<slug> ou <slug>.atendeai.co)
ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS slug text;

ALTER TABLE public.empresas DROP CONSTRAINT IF EXISTS empresas_slug_formato;
ALTER TABLE public.empresas ADD CONSTRAINT empresas_slug_formato
  CHECK (slug IS NULL OR slug ~ '^[a-z0-9]([a-z0-9-]{0,48}[a-z0-9])?$');

CREATE UNIQUE INDEX IF NOT EXISTS empresas_slug_unico ON public.empresas (lower(slug)) WHERE slug IS NOT NULL;

-- Leitura pública apenas dos dados visuais (sem CNPJ, fiscais etc.)
CREATE OR REPLACE FUNCTION public.empresa_marca_publica(p_slug text)
RETURNS TABLE (nome text, titulo text, logo text, logo_escuro text, favicon text,
               cor_primaria_claro text, cor_primaria_escuro text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT e.nome::text, e.titulo::text, e.logo::text, e.logo_escuro::text, e.favicon::text,
         e.cor_primaria_claro::text, e.cor_primaria_escuro::text
  FROM public.empresas e
  WHERE e.slug IS NOT NULL AND lower(e.slug) = lower(trim(p_slug))
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.empresa_marca_publica(text) FROM public;
GRANT EXECUTE ON FUNCTION public.empresa_marca_publica(text) TO anon, authenticated;
