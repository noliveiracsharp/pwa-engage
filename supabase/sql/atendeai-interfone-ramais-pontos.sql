-- AtendeAI · Condomínios · Interfone Virtual: Ramais + vários pontos de QR Code (portões, espaços, SOS).
-- Rode no SQL Editor DEPOIS dos scripts do interfone e da cerca virtual. Seguro para rodar mais de uma vez.
BEGIN;

-- 1) Ramais (lista única do condomínio; pode apontar para um Espaço cadastrado)
CREATE TABLE IF NOT EXISTS public.cond_interfone_ramais (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nome text NOT NULL CHECK (length(trim(nome)) BETWEEN 2 AND 80),
  ramal text NOT NULL CHECK (ramal ~ '^\*?[0-9]{1,6}$'),
  categoria text NOT NULL DEFAULT 'operacional' CHECK (categoria IN ('portaria','administracao','lazer','operacional','emergencia')),
  cond_espaco_id uuid REFERENCES public.cond_espacos(id) ON DELETE SET NULL,
  no_qrcode boolean NOT NULL DEFAULT true,   -- aparece como atalho na página do QR Code
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (condominio_id, ramal)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_interfone_ramais TO authenticated;
GRANT ALL ON public.cond_interfone_ramais TO service_role;
ALTER TABLE public.cond_interfone_ramais ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_interfone_ramais_gestao ON public.cond_interfone_ramais;
CREATE POLICY cond_interfone_ramais_gestao ON public.cond_interfone_ramais FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));
-- Morador só lê os ramais ativos do próprio condomínio.
DROP POLICY IF EXISTS cond_interfone_ramais_morador ON public.cond_interfone_ramais;
CREATE POLICY cond_interfone_ramais_morador ON public.cond_interfone_ramais FOR SELECT TO authenticated
  USING (ativo AND public.cond_morador_de(condominio_id));

-- 2) Pontos de QR Code (cada um com endereço próprio e cerca virtual própria)
CREATE TABLE IF NOT EXISTS public.cond_interfone_pontos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nome text NOT NULL CHECK (length(trim(nome)) BETWEEN 2 AND 80),
  tipo text NOT NULL DEFAULT 'espaco' CHECK (tipo IN ('portao','espaco','sos')),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,60}$'),
  mostrar_unidades boolean NOT NULL DEFAULT false,
  ativo boolean NOT NULL DEFAULT true,
  geo_ativo boolean NOT NULL DEFAULT false,
  geo_lat double precision, geo_lng double precision,
  geo_raio_m integer NOT NULL DEFAULT 80 CHECK (geo_raio_m BETWEEN 30 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_interfone_pontos TO authenticated;
GRANT ALL ON public.cond_interfone_pontos TO service_role;
ALTER TABLE public.cond_interfone_pontos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_interfone_pontos_gestao ON public.cond_interfone_pontos;
CREATE POLICY cond_interfone_pontos_gestao ON public.cond_interfone_pontos FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));

ALTER TABLE public.cond_interfone_chamadas ADD COLUMN IF NOT EXISTS ponto_id uuid REFERENCES public.cond_interfone_pontos(id) ON DELETE SET NULL;
ALTER TABLE public.cond_interfone_chamadas ADD COLUMN IF NOT EXISTS ramal_id uuid REFERENCES public.cond_interfone_ramais(id) ON DELETE SET NULL;

-- 3) Página pública: aceita o endereço do portão principal OU de um ponto. Nunca expõe coordenadas nem moradores.
CREATE OR REPLACE FUNCTION public.cond_interfone_publico(p_slug text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.cond_interfone_config; p public.cond_interfone_pontos; e jsonb; v_un boolean; v_geo boolean;
BEGIN
  SELECT * INTO p FROM public.cond_interfone_pontos WHERE slug = lower(p_slug) AND ativo;
  IF FOUND THEN
    SELECT * INTO c FROM public.cond_interfone_config WHERE condominio_id = p.condominio_id AND ativo;
    IF NOT FOUND THEN RETURN NULL; END IF;
    v_un := p.mostrar_unidades; v_geo := p.geo_ativo AND p.geo_lat IS NOT NULL AND p.geo_lng IS NOT NULL;
  ELSE
    SELECT * INTO c FROM public.cond_interfone_config WHERE slug = lower(p_slug) AND ativo;
    IF NOT FOUND THEN RETURN NULL; END IF;
    v_un := true; v_geo := c.geo_ativo AND c.geo_lat IS NOT NULL AND c.geo_lng IS NOT NULL;
  END IF;
  SELECT to_jsonb(x) INTO e FROM public.empresas x WHERE x.id = c.condominio_id;
  RETURN jsonb_build_object(
    'nome', COALESCE(e->>'nome_fantasia', e->>'nome', e->>'razao_social', 'Condomínio'),
    'logo', COALESCE(e->>'logo_claro', e->>'logo', e->>'logo_url', ''),
    'administracao', c.mostrar_administracao,
    'geo', v_geo,
    'ponto', CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object('nome', p.nome, 'tipo', p.tipo) END,
    'ramais', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', r.id, 'nome', r.nome, 'ramal', r.ramal, 'categoria', r.categoria, 'atalho', r.no_qrcode) ORDER BY r.nome), '[]'::jsonb)
                 FROM public.cond_interfone_ramais r WHERE r.condominio_id = c.condominio_id AND r.ativo),
    'blocos', CASE WHEN NOT v_un THEN '[]'::jsonb ELSE (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', b.id, 'nome', b.nome,
        'unidades', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', un.id, 'numero', un.numero) ORDER BY un.numero), '[]'::jsonb)
                       FROM public.cond_unidades un WHERE un.cond_bloco_id = b.id AND COALESCE(un.status, true)))
        ORDER BY b.ordem, b.nome), '[]'::jsonb)
      FROM public.cond_blocos b WHERE b.condominio_id = c.condominio_id) END
  );
END $$;
GRANT EXECUTE ON FUNCTION public.cond_interfone_publico(text) TO anon, authenticated;

-- 4) Chamar: resolve ponto/ramal, valida a cerca do ponto e reaproveita o motor de transbordo existente.
CREATE OR REPLACE FUNCTION public.cond_interfone_chamar_v2(p_slug text, p_destino text, p_unidade uuid, p_ramal uuid, p_nome text, p_motivo text, p_foto text, p_lat double precision, p_lng double precision)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.cond_interfone_pontos; c public.cond_interfone_config; r public.cond_interfone_ramais; d double precision; v jsonb; v_dest text := p_destino;
BEGIN
  SELECT * INTO p FROM public.cond_interfone_pontos WHERE slug = lower(p_slug) AND ativo;
  IF FOUND THEN
    SELECT * INTO c FROM public.cond_interfone_config WHERE condominio_id = p.condominio_id AND ativo;
    IF NOT FOUND THEN RAISE EXCEPTION 'Interfone indisponível'; END IF;
    IF p_destino = 'unidade' AND NOT p.mostrar_unidades THEN RAISE EXCEPTION 'Este ponto não chama unidades'; END IF;
    IF p.geo_ativo AND p.geo_lat IS NOT NULL AND p.geo_lng IS NOT NULL THEN
      IF p_lat IS NULL OR p_lng IS NULL THEN RAISE EXCEPTION 'Permita a localização para chamar pelo interfone'; END IF;
      d := 2 * 6371000 * asin(sqrt(power(sin(radians(p_lat - p.geo_lat) / 2), 2)
           + cos(radians(p.geo_lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - p.geo_lng) / 2), 2)));
      IF d > p.geo_raio_m THEN RAISE EXCEPTION 'Você precisa estar no local do QR Code para chamar'; END IF;
    END IF;
  ELSE
    SELECT * INTO c FROM public.cond_interfone_config WHERE slug = lower(p_slug) AND ativo;
    IF NOT FOUND THEN RAISE EXCEPTION 'Interfone indisponível'; END IF;
    IF c.geo_ativo AND c.geo_lat IS NOT NULL AND c.geo_lng IS NOT NULL THEN
      IF p_lat IS NULL OR p_lng IS NULL THEN RAISE EXCEPTION 'Permita a localização para chamar pelo interfone'; END IF;
      d := 2 * 6371000 * asin(sqrt(power(sin(radians(p_lat - c.geo_lat) / 2), 2)
           + cos(radians(c.geo_lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - c.geo_lng) / 2), 2)));
      IF d > c.geo_raio_m THEN RAISE EXCEPTION 'Você precisa estar no portão do condomínio para chamar'; END IF;
    END IF;
  END IF;
  IF p_destino = 'ramal' THEN
    SELECT * INTO r FROM public.cond_interfone_ramais WHERE id = p_ramal AND condominio_id = c.condominio_id AND ativo;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ramal não encontrado'; END IF;
    -- Ramal é atendido pela equipe (central); administração vai para a fila da administração.
    v_dest := CASE WHEN r.categoria = 'administracao' THEN 'administracao' ELSE 'portaria' END;
  END IF;
  v := public.cond_interfone_chamar(c.slug, v_dest, p_unidade, p_nome, p_motivo, p_foto);
  UPDATE public.cond_interfone_chamadas SET ponto_id = p.id, ramal_id = r.id WHERE id = (v->>'id')::uuid;
  RETURN v;
END $$;
REVOKE ALL ON FUNCTION public.cond_interfone_chamar_v2(text, text, uuid, uuid, text, text, text, double precision, double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cond_interfone_chamar_v2(text, text, uuid, uuid, text, text, text, double precision, double precision) TO anon, authenticated;
COMMIT;
