-- AtendeAI · Condomínios · (1) Vitrine de Pets  (2) Galeria de Fotos & Eventos
-- Idempotente. Rode no SQL Editor. Depende de cond_morador_de (script interfone-whatsapp-achados).

-- ===== 1. Pets =====
ALTER TABLE public.cond_unidades_pets ADD COLUMN IF NOT EXISTS desaparecido boolean NOT NULL DEFAULT false;
ALTER TABLE public.cond_unidades_pets ADD COLUMN IF NOT EXISTS desaparecido_em timestamptz;
ALTER TABLE public.cond_unidades_pets ADD COLUMN IF NOT EXISTS desaparecido_obs text;
ALTER TABLE public.cond_unidades_pets ADD COLUMN IF NOT EXISTS aparece_vitrine boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.cond_gestor_de(p_condominio uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.app_is_master() OR p_condominio IN (SELECT public.cond_empresas_visiveis())
$$;

-- Vitrine: só moradores e gestão do condomínio. Telefone do tutor serve apenas ao botão "Achei".
CREATE OR REPLACE FUNCTION public.cond_pets_vitrine(p_condominio uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', p.id, 'nome', p.nome, 'especie', p.especie, 'raca', p.raca, 'porte', p.porte, 'cor', p.cor,
      'foto_url', p.foto_url, 'observacoes', p.observacoes, 'unidade', un.numero, 'bloco', bl.nome,
      'desaparecido', p.desaparecido, 'desaparecido_em', p.desaparecido_em, 'desaparecido_obs', p.desaparecido_obs,
      'meu', p.cond_unidade_id IN (SELECT public.cond_minhas_unidades()),
      'tutor', split_part(t.nome, ' ', 1), 'telefone', t.telefone) ORDER BY p.desaparecido DESC, p.nome), '[]'::jsonb)
  FROM public.cond_unidades_pets p
  JOIN public.cond_unidades un ON un.id = p.cond_unidade_id
  LEFT JOIN public.cond_blocos bl ON bl.id = un.cond_bloco_id
  LEFT JOIN LATERAL (
    SELECT us.nome, COALESCE(NULLIF(to_jsonb(us)->>'whatsapp',''), NULLIF(to_jsonb(us)->>'celular',''), NULLIF(to_jsonb(us)->>'telefone','')) AS telefone
    FROM public.cond_unidades_vinculos v JOIN public.usuarios us ON us.id = v.usuario_id
    WHERE v.cond_unidade_id = un.id AND COALESCE(v.status, true) AND NOT COALESCE(v.arquivado, false) AND v.is_residente
    ORDER BY (v.papel = 'proprietario') DESC, v.created_at LIMIT 1) t ON true
  WHERE un.condominio_id = p_condominio AND p.aparece_vitrine
    AND (public.cond_morador_de(p_condominio) OR public.cond_gestor_de(p_condominio))
$$;

-- Tutor (morador da unidade) ou gestão marca/desmarca desaparecido.
CREATE OR REPLACE FUNCTION public.cond_pet_desaparecido(p_id uuid, p_flag boolean, p_obs text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_unid uuid; v_cond uuid;
BEGIN
  SELECT p.cond_unidade_id, un.condominio_id INTO v_unid, v_cond
    FROM public.cond_unidades_pets p JOIN public.cond_unidades un ON un.id = p.cond_unidade_id WHERE p.id = p_id;
  IF v_unid IS NULL THEN RAISE EXCEPTION 'Pet não encontrado'; END IF;
  IF NOT (v_unid IN (SELECT public.cond_minhas_unidades()) OR public.cond_gestor_de(v_cond)) THEN
    RAISE EXCEPTION 'Sem permissão'; END IF;
  UPDATE public.cond_unidades_pets SET desaparecido = p_flag,
    desaparecido_em = CASE WHEN p_flag THEN now() ELSE NULL END,
    desaparecido_obs = CASE WHEN p_flag THEN NULLIF(trim(p_obs), '') ELSE NULL END
  WHERE id = p_id;
END $$;
GRANT EXECUTE ON FUNCTION public.cond_gestor_de(uuid), public.cond_pets_vitrine(uuid), public.cond_pet_desaparecido(uuid, boolean, text) TO authenticated;

-- ===== 2. Galeria =====
CREATE TABLE IF NOT EXISTS public.cond_albuns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL,
  titulo text NOT NULL,
  descricao text,
  data_evento date,
  capa_url text,
  publicado boolean NOT NULL DEFAULT false,
  permite_comentarios boolean NOT NULL DEFAULT true,
  permite_reacoes boolean NOT NULL DEFAULT true,
  criado_por uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.cond_album_fotos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  album_id uuid NOT NULL REFERENCES public.cond_albuns(id) ON DELETE CASCADE,
  url text NOT NULL,
  legenda text,
  ordem int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.cond_foto_reacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  foto_id uuid NOT NULL REFERENCES public.cond_album_fotos(id) ON DELETE CASCADE,
  usuario_id uuid NOT NULL DEFAULT auth.uid(),
  tipo text NOT NULL CHECK (tipo IN ('curti','amei','festa','haha','uau')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (foto_id, usuario_id)
);
CREATE TABLE IF NOT EXISTS public.cond_foto_comentarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  foto_id uuid NOT NULL REFERENCES public.cond_album_fotos(id) ON DELETE CASCADE,
  usuario_id uuid NOT NULL DEFAULT auth.uid(),
  autor_nome text,
  texto text NOT NULL CHECK (char_length(texto) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cond_albuns_cond_idx ON public.cond_albuns(condominio_id);
CREATE INDEX IF NOT EXISTS cond_album_fotos_album_idx ON public.cond_album_fotos(album_id);
CREATE INDEX IF NOT EXISTS cond_foto_reacoes_foto_idx ON public.cond_foto_reacoes(foto_id);
CREATE INDEX IF NOT EXISTS cond_foto_comentarios_foto_idx ON public.cond_foto_comentarios(foto_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_albuns, public.cond_album_fotos, public.cond_foto_reacoes, public.cond_foto_comentarios TO authenticated;
GRANT ALL ON public.cond_albuns, public.cond_album_fotos, public.cond_foto_reacoes, public.cond_foto_comentarios TO service_role;
ALTER TABLE public.cond_albuns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cond_album_fotos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cond_foto_reacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cond_foto_comentarios ENABLE ROW LEVEL SECURITY;

-- Autor do comentário vem do cadastro (não do navegador).
CREATE OR REPLACE FUNCTION public.cond_foto_comentario_autor() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.usuario_id := auth.uid();
  SELECT nome INTO NEW.autor_nome FROM public.usuarios WHERE id = auth.uid();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_cond_foto_comentario_autor ON public.cond_foto_comentarios;
CREATE TRIGGER trg_cond_foto_comentario_autor BEFORE INSERT ON public.cond_foto_comentarios
  FOR EACH ROW EXECUTE FUNCTION public.cond_foto_comentario_autor();

-- Helpers: condomínio de uma foto
CREATE OR REPLACE FUNCTION public.cond_album_da_foto(p_foto uuid)
RETURNS public.cond_albuns LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.* FROM public.cond_albuns a JOIN public.cond_album_fotos f ON f.album_id = a.id WHERE f.id = p_foto
$$;
GRANT EXECUTE ON FUNCTION public.cond_album_da_foto(uuid) TO authenticated;

DROP POLICY IF EXISTS cond_albuns_gestao ON public.cond_albuns;
CREATE POLICY cond_albuns_gestao ON public.cond_albuns FOR ALL TO authenticated
  USING (public.cond_gestor_de(condominio_id)) WITH CHECK (public.cond_gestor_de(condominio_id));
DROP POLICY IF EXISTS cond_albuns_morador ON public.cond_albuns;
CREATE POLICY cond_albuns_morador ON public.cond_albuns FOR SELECT TO authenticated
  USING (publicado AND public.cond_morador_de(condominio_id));

DROP POLICY IF EXISTS cond_album_fotos_gestao ON public.cond_album_fotos;
CREATE POLICY cond_album_fotos_gestao ON public.cond_album_fotos FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.cond_albuns a WHERE a.id = album_id AND public.cond_gestor_de(a.condominio_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.cond_albuns a WHERE a.id = album_id AND public.cond_gestor_de(a.condominio_id)));
DROP POLICY IF EXISTS cond_album_fotos_morador ON public.cond_album_fotos;
CREATE POLICY cond_album_fotos_morador ON public.cond_album_fotos FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.cond_albuns a WHERE a.id = album_id AND a.publicado AND public.cond_morador_de(a.condominio_id)));

-- Reações: todos que veem a foto leem; cada um grava/remove só a própria.
DROP POLICY IF EXISTS cond_foto_reacoes_ler ON public.cond_foto_reacoes;
CREATE POLICY cond_foto_reacoes_ler ON public.cond_foto_reacoes FOR SELECT TO authenticated
  USING ((SELECT public.cond_gestor_de(a.condominio_id) OR (a.publicado AND public.cond_morador_de(a.condominio_id)) FROM public.cond_album_da_foto(foto_id) a));
DROP POLICY IF EXISTS cond_foto_reacoes_minha ON public.cond_foto_reacoes;
CREATE POLICY cond_foto_reacoes_minha ON public.cond_foto_reacoes FOR ALL TO authenticated
  USING (usuario_id = auth.uid())
  WITH CHECK (usuario_id = auth.uid() AND (SELECT a.permite_reacoes AND (public.cond_gestor_de(a.condominio_id) OR (a.publicado AND public.cond_morador_de(a.condominio_id))) FROM public.cond_album_da_foto(foto_id) a));

-- Comentários: leitura igual; inserção só se o álbum permitir; autor ou gestão removem.
DROP POLICY IF EXISTS cond_foto_comentarios_ler ON public.cond_foto_comentarios;
CREATE POLICY cond_foto_comentarios_ler ON public.cond_foto_comentarios FOR SELECT TO authenticated
  USING ((SELECT public.cond_gestor_de(a.condominio_id) OR (a.publicado AND public.cond_morador_de(a.condominio_id)) FROM public.cond_album_da_foto(foto_id) a));
DROP POLICY IF EXISTS cond_foto_comentarios_inserir ON public.cond_foto_comentarios;
CREATE POLICY cond_foto_comentarios_inserir ON public.cond_foto_comentarios FOR INSERT TO authenticated
  WITH CHECK ((SELECT a.permite_comentarios AND (public.cond_gestor_de(a.condominio_id) OR (a.publicado AND public.cond_morador_de(a.condominio_id))) FROM public.cond_album_da_foto(foto_id) a));
DROP POLICY IF EXISTS cond_foto_comentarios_apagar ON public.cond_foto_comentarios;
CREATE POLICY cond_foto_comentarios_apagar ON public.cond_foto_comentarios FOR DELETE TO authenticated
  USING (usuario_id = auth.uid() OR (SELECT public.cond_gestor_de(a.condominio_id) FROM public.cond_album_da_foto(foto_id) a));

-- Menu (funções filhas): cadastre /condominios/pets e /condominios/galeria em Funções para controlar por perfil.
