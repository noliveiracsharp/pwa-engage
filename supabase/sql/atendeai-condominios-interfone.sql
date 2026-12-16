-- AtendeAI · Condomínios · Interfone Virtual (QR Code, vídeo, transbordo, preparado para abrir porta)
-- LGPD: a página pública nunca recebe nomes, telefones ou ocupação; histórico guardado por 90 dias.
-- Seguro para rodar mais de uma vez. Rode no SQL Editor.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.cond_interfone_config (
  condominio_id uuid PRIMARY KEY REFERENCES public.empresas(id) ON DELETE CASCADE,
  ativo boolean NOT NULL DEFAULT false,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,60}$'),
  toque_segundos integer NOT NULL DEFAULT 20 CHECK (toque_segundos BETWEEN 10 AND 120),
  menores_recebem boolean NOT NULL DEFAULT false,
  central_ativa boolean NOT NULL DEFAULT true,
  mostrar_administracao boolean NOT NULL DEFAULT true,
  porta_endpoint text,          -- reservado: relé/controladora de acesso (próxima etapa)
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_interfone_config TO authenticated;
GRANT ALL ON public.cond_interfone_config TO service_role;
ALTER TABLE public.cond_interfone_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_interfone_config_gestao ON public.cond_interfone_config;
CREATE POLICY cond_interfone_config_gestao ON public.cond_interfone_config FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));

-- Prestador só recebe se marcado; morador recebe salvo se desmarcado (NULL = padrão).
ALTER TABLE public.cond_unidades_vinculos ADD COLUMN IF NOT EXISTS interfone_recebe boolean;

CREATE TABLE IF NOT EXISTS public.cond_interfone_chamadas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  destino text NOT NULL CHECK (destino IN ('unidade','portaria','administracao')),
  cond_unidade_id uuid REFERENCES public.cond_unidades(id) ON DELETE SET NULL,
  visitante_nome text NOT NULL,
  motivo text,
  foto text,
  token text NOT NULL,
  sala text NOT NULL,
  etapas jsonb NOT NULL DEFAULT '[]'::jsonb,
  toque_segundos integer NOT NULL DEFAULT 20,
  status text NOT NULL DEFAULT 'chamando' CHECK (status IN ('chamando','atendida','nao_atendida','cancelada','encerrada')),
  atendido_por uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
  atendido_em timestamptz,
  encerrado_em timestamptz,
  recusas uuid[] NOT NULL DEFAULT '{}',
  porta_aberta_em timestamptz,
  porta_aberta_por uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.cond_interfone_chamadas TO authenticated;
GRANT ALL ON public.cond_interfone_chamadas TO service_role;
ALTER TABLE public.cond_interfone_chamadas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_interfone_chamadas_gestao ON public.cond_interfone_chamadas;
CREATE POLICY cond_interfone_chamadas_gestao ON public.cond_interfone_chamadas FOR SELECT TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));
CREATE INDEX IF NOT EXISTS cond_interfone_chamadas_idx ON public.cond_interfone_chamadas(condominio_id, created_at DESC);
CREATE INDEX IF NOT EXISTS cond_interfone_chamando_idx ON public.cond_interfone_chamadas(status) WHERE status = 'chamando';

-- Etapa atual (espelha etapaAtual em src/lib/interfone.ts); -1 = tempo esgotado.
CREATE OR REPLACE FUNCTION public.cond_interfone_etapa(c public.cond_interfone_chamadas)
RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN jsonb_array_length(c.etapas) = 0 THEN -1
    WHEN floor(extract(epoch FROM now() - c.created_at) / greatest(5, c.toque_segundos))::int < jsonb_array_length(c.etapas)
      THEN floor(extract(epoch FROM now() - c.created_at) / greatest(5, c.toque_segundos))::int
    ELSE -1 END
$$;

-- Está tocando para este usuário? (cumulativo até a etapa atual; 'central' = gestão do condomínio)
CREATE OR REPLACE FUNCTION public.cond_interfone_toca_para(c public.cond_interfone_chamadas, p_usuario uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.status = 'chamando' AND public.cond_interfone_etapa(c) >= 0 AND NOT (p_usuario = ANY(c.recusas)) AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(c.etapas) WITH ORDINALITY e(lista, i), jsonb_array_elements_text(e.lista) u(id)
     WHERE e.i - 1 <= public.cond_interfone_etapa(c)
       AND (u.id = p_usuario::text OR (u.id = 'central' AND (public.app_is_master() OR c.condominio_id IN (SELECT public.cond_empresas_visiveis()))))
  )
$$;

-- Página pública: só torres e números (sem ocupação, sem nomes).
CREATE OR REPLACE FUNCTION public.cond_interfone_publico(p_slug text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'nome', COALESCE(to_jsonb(e)->>'nome_fantasia', to_jsonb(e)->>'nome', to_jsonb(e)->>'razao_social', 'Condomínio'),
    'logo', COALESCE(to_jsonb(e)->>'logo_claro', to_jsonb(e)->>'logo', to_jsonb(e)->>'logo_url', ''),
    'administracao', c.mostrar_administracao,
    'blocos', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', b.id, 'nome', b.nome,
        'unidades', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', un.id, 'numero', un.numero) ORDER BY un.numero), '[]'::jsonb)
                       FROM public.cond_unidades un WHERE un.cond_bloco_id = b.id AND COALESCE(un.status, true)))
        ORDER BY b.ordem, b.nome), '[]'::jsonb)
      FROM public.cond_blocos b WHERE b.condominio_id = c.condominio_id)
  )
  FROM public.cond_interfone_config c JOIN public.empresas e ON e.id = c.condominio_id
  WHERE c.slug = lower(p_slug) AND c.ativo
$$;

CREATE OR REPLACE FUNCTION public.cond_interfone_chamar(p_slug text, p_destino text, p_unidade uuid, p_nome text, p_motivo text, p_foto text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.cond_interfone_config; v_etapas jsonb := '[]'::jsonb; e1 jsonb; e2 jsonb; e3 jsonb; v_id uuid; v_tok text; v_sala text;
BEGIN
  SELECT * INTO c FROM public.cond_interfone_config WHERE slug = lower(p_slug) AND ativo;
  IF NOT FOUND THEN RAISE EXCEPTION 'Interfone indisponível'; END IF;
  IF length(trim(COALESCE(p_nome, ''))) < 2 THEN RAISE EXCEPTION 'Informe seu nome'; END IF;
  IF p_destino NOT IN ('unidade','portaria','administracao') THEN RAISE EXCEPTION 'Destino inválido'; END IF;
  IF p_foto IS NOT NULL AND length(p_foto) > 400000 THEN p_foto := NULL; END IF;
  -- Anti-trote: máximo 1 chamada por unidade/destino a cada 60s e 30 por minuto no condomínio.
  IF EXISTS (SELECT 1 FROM public.cond_interfone_chamadas WHERE condominio_id = c.condominio_id AND destino = p_destino
              AND cond_unidade_id IS NOT DISTINCT FROM p_unidade AND created_at > now() - interval '60 seconds' AND status IN ('chamando','nao_atendida','cancelada'))
     OR (SELECT count(*) FROM public.cond_interfone_chamadas WHERE condominio_id = c.condominio_id AND created_at > now() - interval '1 minute') >= 30 THEN
    RAISE EXCEPTION 'Aguarde um minuto para chamar novamente';
  END IF;
  IF p_destino = 'unidade' THEN
    IF NOT EXISTS (SELECT 1 FROM public.cond_unidades WHERE id = p_unidade AND condominio_id = c.condominio_id) THEN RAISE EXCEPTION 'Unidade não encontrada'; END IF;
    WITH p AS (
      SELECT v.usuario_id, v.papel, v.interfone_recebe,
             CASE WHEN u.data_nascimento IS NULL THEN NULL ELSE date_part('year', age(CURRENT_DATE, u.data_nascimento::date)) END AS idade
        FROM public.cond_unidades_vinculos v JOIN public.usuarios u ON u.id = v.usuario_id
       WHERE v.cond_unidade_id = p_unidade AND COALESCE(v.status, true) AND NOT COALESCE(v.arquivado, false)
         AND (v.data_fim IS NULL OR v.data_fim >= CURRENT_DATE)
    )
    SELECT
      (SELECT jsonb_agg(DISTINCT usuario_id) FROM p WHERE papel IN ('proprietario','inquilino') AND interfone_recebe IS DISTINCT FROM false AND (c.menores_recebem OR idade IS NULL OR idade >= 18)),
      (SELECT jsonb_agg(DISTINCT usuario_id) FROM p WHERE papel IN ('familiar','preposto') AND interfone_recebe IS DISTINCT FROM false AND (c.menores_recebem OR idade IS NULL OR idade >= 18)),
      (SELECT jsonb_agg(DISTINCT usuario_id) FROM p WHERE papel = 'prestador' AND interfone_recebe IS TRUE)
    INTO e1, e2, e3;
    IF e1 IS NOT NULL THEN v_etapas := v_etapas || jsonb_build_array(e1); END IF;
    IF e2 IS NOT NULL THEN v_etapas := v_etapas || jsonb_build_array(e2); END IF;
    IF e3 IS NOT NULL THEN v_etapas := v_etapas || jsonb_build_array(e3); END IF;
  ELSE
    p_unidade := NULL;
  END IF;
  IF c.central_ativa OR p_destino <> 'unidade' THEN v_etapas := v_etapas || jsonb_build_array(jsonb_build_array('central')); END IF;

  -- LGPD: histórico de chamadas por 90 dias.
  DELETE FROM public.cond_interfone_chamadas WHERE condominio_id = c.condominio_id AND created_at < now() - interval '90 days';

  v_tok := encode(extensions.gen_random_bytes(18), 'hex');
  v_sala := 'atendeai-if' || substr(encode(extensions.gen_random_bytes(10), 'hex'), 1, 16);
  INSERT INTO public.cond_interfone_chamadas (condominio_id, destino, cond_unidade_id, visitante_nome, motivo, foto, token, sala, etapas, toque_segundos)
  VALUES (c.condominio_id, p_destino, p_unidade, left(trim(p_nome), 80), left(NULLIF(trim(COALESCE(p_motivo, '')), ''), 120), p_foto, v_tok, v_sala, v_etapas, c.toque_segundos)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'token', v_tok);
END $$;

-- Visitante acompanha a própria chamada (só com o token); a sala só é revelada após atender.
CREATE OR REPLACE FUNCTION public.cond_interfone_visitante(p_id uuid, p_token text, p_cancelar boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.cond_interfone_chamadas; v_et int;
BEGIN
  SELECT * INTO c FROM public.cond_interfone_chamadas WHERE id = p_id AND token = p_token FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'invalida'); END IF;
  IF c.status = 'chamando' THEN
    v_et := public.cond_interfone_etapa(c);
    IF p_cancelar THEN UPDATE public.cond_interfone_chamadas SET status = 'cancelada', encerrado_em = now() WHERE id = p_id; RETURN jsonb_build_object('status', 'cancelada'); END IF;
    IF v_et < 0 THEN UPDATE public.cond_interfone_chamadas SET status = 'nao_atendida', encerrado_em = now() WHERE id = p_id; RETURN jsonb_build_object('status', 'nao_atendida'); END IF;
    RETURN jsonb_build_object('status', 'chamando', 'etapa', v_et + 1, 'total', jsonb_array_length(c.etapas),
      'central', c.etapas->v_et ? 'central');
  END IF;
  IF c.status = 'atendida' AND p_cancelar THEN UPDATE public.cond_interfone_chamadas SET status = 'encerrada', encerrado_em = now() WHERE id = p_id; RETURN jsonb_build_object('status', 'encerrada'); END IF;
  RETURN jsonb_build_object('status', c.status, 'sala', CASE WHEN c.status = 'atendida' THEN c.sala END,
    'porta_aberta', c.porta_aberta_em IS NOT NULL);
END $$;

-- Chamadas tocando para o usuário logado (morador, prestador ou gestão/central).
CREATE OR REPLACE FUNCTION public.cond_interfone_tocando()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', c.id, 'destino', c.destino, 'visitante_nome', c.visitante_nome, 'motivo', c.motivo, 'foto', c.foto,
      'created_at', c.created_at, 'unidade', un.numero, 'bloco', b.nome,
      'central', c.etapas->public.cond_interfone_etapa(c) ? 'central'
    ) ORDER BY c.created_at), '[]'::jsonb)
  FROM public.cond_interfone_chamadas c
  LEFT JOIN public.cond_unidades un ON un.id = c.cond_unidade_id
  LEFT JOIN public.cond_blocos b ON b.id = un.cond_bloco_id
  WHERE c.status = 'chamando' AND c.created_at > now() - interval '10 minutes'
    AND public.cond_interfone_toca_para(c, auth.uid())
$$;

CREATE OR REPLACE FUNCTION public.cond_interfone_responder(p_id uuid, p_acao text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.cond_interfone_chamadas;
BEGIN
  SELECT * INTO c FROM public.cond_interfone_chamadas WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Chamada não encontrada'; END IF;
  IF p_acao = 'atender' THEN
    IF NOT public.cond_interfone_toca_para(c, auth.uid()) THEN RAISE EXCEPTION 'Esta chamada já foi atendida ou encerrada'; END IF;
    UPDATE public.cond_interfone_chamadas SET status = 'atendida', atendido_por = auth.uid(), atendido_em = now() WHERE id = p_id;
    RETURN jsonb_build_object('sala', c.sala);
  ELSIF p_acao = 'recusar' THEN
    UPDATE public.cond_interfone_chamadas SET recusas = array_append(recusas, auth.uid()) WHERE id = p_id AND NOT (auth.uid() = ANY(recusas));
    RETURN jsonb_build_object('ok', true);
  ELSIF p_acao = 'encerrar' THEN
    IF c.atendido_por IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Sem permissão'; END IF;
    UPDATE public.cond_interfone_chamadas SET status = 'encerrada', encerrado_em = now() WHERE id = p_id AND status = 'atendida';
    RETURN jsonb_build_object('ok', true);
  ELSIF p_acao = 'abrir_porta' THEN
    -- Preparado para a fechadura: registra quem liberou; o acionamento físico vem na próxima etapa.
    IF c.atendido_por IS DISTINCT FROM auth.uid() OR c.status <> 'atendida' THEN RAISE EXCEPTION 'Só quem atendeu pode liberar a entrada'; END IF;
    UPDATE public.cond_interfone_chamadas SET porta_aberta_em = now(), porta_aberta_por = auth.uid() WHERE id = p_id;
    RETURN jsonb_build_object('ok', true, 'acionado', (SELECT porta_endpoint IS NOT NULL FROM public.cond_interfone_config WHERE condominio_id = c.condominio_id));
  END IF;
  RAISE EXCEPTION 'Ação inválida';
END $$;

REVOKE ALL ON FUNCTION public.cond_interfone_publico(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cond_interfone_chamar(text, text, uuid, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cond_interfone_visitante(uuid, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cond_interfone_publico(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cond_interfone_chamar(text, text, uuid, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cond_interfone_visitante(uuid, text, boolean) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cond_interfone_tocando() TO authenticated;
GRANT EXECUTE ON FUNCTION public.cond_interfone_responder(uuid, text) TO authenticated;

INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Interfone Virtual', '/condominios/interfone', 'BellRing', false, 9, true, p.id
  FROM (SELECT id FROM public.funcoes WHERE path = '/condominios' AND funcoes_pai_id IS NULL LIMIT 1) p
 WHERE NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = '/condominios/interfone');

COMMIT;
NOTIFY pgrst, 'reload schema';
