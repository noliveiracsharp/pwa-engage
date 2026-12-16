-- Interfone Virtual: cerca virtual (geolocalização) contra trotes à distância.
-- Seguro para rodar mais de uma vez. Rode no SQL Editor depois do script do interfone.
BEGIN;
ALTER TABLE public.cond_interfone_config ADD COLUMN IF NOT EXISTS geo_ativo boolean NOT NULL DEFAULT false;
ALTER TABLE public.cond_interfone_config ADD COLUMN IF NOT EXISTS geo_lat double precision;
ALTER TABLE public.cond_interfone_config ADD COLUMN IF NOT EXISTS geo_lng double precision;
ALTER TABLE public.cond_interfone_config ADD COLUMN IF NOT EXISTS geo_raio_m integer NOT NULL DEFAULT 150;
ALTER TABLE public.cond_interfone_config DROP CONSTRAINT IF EXISTS cond_interfone_config_geo_raio_chk;
ALTER TABLE public.cond_interfone_config ADD CONSTRAINT cond_interfone_config_geo_raio_chk CHECK (geo_raio_m BETWEEN 30 AND 2000);

-- Página pública: informa só SE exige localização (nunca as coordenadas).
CREATE OR REPLACE FUNCTION public.cond_interfone_publico(p_slug text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'nome', COALESCE(to_jsonb(e)->>'nome_fantasia', to_jsonb(e)->>'nome', to_jsonb(e)->>'razao_social', 'Condomínio'),
    'logo', COALESCE(to_jsonb(e)->>'logo_claro', to_jsonb(e)->>'logo', to_jsonb(e)->>'logo_url', ''),
    'administracao', c.mostrar_administracao,
    'geo', (c.geo_ativo AND c.geo_lat IS NOT NULL AND c.geo_lng IS NOT NULL),
    'blocos', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', b.id, 'nome', b.nome,
        'unidades', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', un.id, 'numero', un.numero) ORDER BY un.numero), '[]'::jsonb)
                       FROM public.cond_unidades un WHERE un.cond_bloco_id = b.id AND COALESCE(un.status, true)))
        ORDER BY b.ordem, b.nome), '[]'::jsonb)
      FROM public.cond_blocos b WHERE b.condominio_id = c.condominio_id)
  )
  FROM public.cond_interfone_config c JOIN public.empresas e ON e.id = c.condominio_id
  WHERE c.slug = lower(p_slug) AND c.ativo
$$;

-- Nova versão com localização: valida a distância no servidor (fórmula de Haversine).
CREATE OR REPLACE FUNCTION public.cond_interfone_chamar(p_slug text, p_destino text, p_unidade uuid, p_nome text, p_motivo text, p_foto text, p_lat double precision, p_lng double precision)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.cond_interfone_config; d double precision;
BEGIN
  SELECT * INTO c FROM public.cond_interfone_config WHERE slug = lower(p_slug) AND ativo;
  IF NOT FOUND THEN RAISE EXCEPTION 'Interfone indisponível'; END IF;
  IF c.geo_ativo AND c.geo_lat IS NOT NULL AND c.geo_lng IS NOT NULL THEN
    IF p_lat IS NULL OR p_lng IS NULL THEN RAISE EXCEPTION 'Permita a localização para chamar pelo interfone'; END IF;
    d := 2 * 6371000 * asin(sqrt(power(sin(radians(p_lat - c.geo_lat) / 2), 2)
         + cos(radians(c.geo_lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - c.geo_lng) / 2), 2)));
    IF d > c.geo_raio_m THEN RAISE EXCEPTION 'Você precisa estar no portão do condomínio para chamar'; END IF;
  END IF;
  RETURN public.cond_interfone_chamar(p_slug, p_destino, p_unidade, p_nome, p_motivo, p_foto);
END $$;

-- A versão antiga (sem localização) deixa de ser pública: só a nova chama por dentro.
REVOKE ALL ON FUNCTION public.cond_interfone_chamar(text, text, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cond_interfone_chamar(text, text, uuid, text, text, text, double precision, double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cond_interfone_chamar(text, text, uuid, text, text, text, double precision, double precision) TO anon, authenticated;
COMMIT;
