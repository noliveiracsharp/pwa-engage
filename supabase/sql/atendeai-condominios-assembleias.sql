-- AtendeAI · Condomínios · Assembleias (AGO/AGE, presencial/virtual/mista, Lei 14.309/2022)
-- 1ª/2ª convocação, mesa (presidente/secretário), pautas com quórum legal, procurações,
-- check-in com adimplência, votos imutáveis com IP/navegador/hash encadeado e ata.
-- Seguro para rodar mais de uma vez. Rode no SQL Editor.
BEGIN;

CREATE TABLE IF NOT EXISTS public.cond_assembleias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid REFERENCES public.empresas(id) ON DELETE SET NULL,
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  titulo text NOT NULL,
  tipo text NOT NULL DEFAULT 'AGO' CHECK (tipo IN ('AGO','AGE')),
  formato text NOT NULL DEFAULT 'presencial' CHECK (formato IN ('presencial','virtual','mista')),
  data_hora timestamptz,
  data_hora_2a timestamptz,
  local text,
  link_video text,
  edital text,
  criterio_peso text NOT NULL DEFAULT 'fracao_ideal' CHECK (criterio_peso IN ('fracao_ideal','unidade')),
  limite_procuracoes integer NOT NULL DEFAULT 0 CHECK (limite_procuracoes >= 0),
  presidente text,
  secretario text,
  status text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','convocada','em_andamento','sessao_permanente','finalizada','cancelada')),
  sessao_ate timestamptz,
  aberta_em timestamptz,
  finalizada_em timestamptz,
  ata_html text,
  criado_por uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_assembleias TO authenticated;
GRANT ALL ON public.cond_assembleias TO service_role;
ALTER TABLE public.cond_assembleias ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_assembleias_gestao ON public.cond_assembleias;
CREATE POLICY cond_assembleias_gestao ON public.cond_assembleias FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));
CREATE INDEX IF NOT EXISTS cond_assembleias_cond_idx ON public.cond_assembleias(condominio_id, data_hora DESC);

CREATE TABLE IF NOT EXISTS public.cond_assembleia_pautas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assembleia_id uuid NOT NULL REFERENCES public.cond_assembleias(id) ON DELETE CASCADE,
  ordem integer NOT NULL DEFAULT 0,
  titulo text NOT NULL,
  descricao text,
  quorum text NOT NULL DEFAULT 'simples' CHECK (quorum IN ('simples','absoluta','dois_tercos','unanimidade','eleicao')),
  status text NOT NULL DEFAULT 'aguardando' CHECK (status IN ('aguardando','em_votacao','encerrada')),
  aberta_em timestamptz,
  encerrada_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_assembleia_pautas TO authenticated;
GRANT ALL ON public.cond_assembleia_pautas TO service_role;
ALTER TABLE public.cond_assembleia_pautas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_assembleia_pautas_gestao ON public.cond_assembleia_pautas;
CREATE POLICY cond_assembleia_pautas_gestao ON public.cond_assembleia_pautas FOR ALL TO authenticated
  USING (assembleia_id IN (SELECT a.id FROM public.cond_assembleias a WHERE public.app_is_master() OR a.condominio_id IN (SELECT public.cond_empresas_visiveis())))
  WITH CHECK (assembleia_id IN (SELECT a.id FROM public.cond_assembleias a WHERE public.app_is_master() OR a.condominio_id IN (SELECT public.cond_empresas_visiveis())));
CREATE INDEX IF NOT EXISTS cond_assembleia_pautas_idx ON public.cond_assembleia_pautas(assembleia_id, ordem);

CREATE TABLE IF NOT EXISTS public.cond_assembleia_opcoes_voto (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pauta_id uuid NOT NULL REFERENCES public.cond_assembleia_pautas(id) ON DELETE CASCADE,
  ordem integer NOT NULL DEFAULT 0,
  descricao text NOT NULL,
  tipo text NOT NULL DEFAULT 'outro' CHECK (tipo IN ('sim','nao','abstencao','outro'))
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_assembleia_opcoes_voto TO authenticated;
GRANT ALL ON public.cond_assembleia_opcoes_voto TO service_role;
ALTER TABLE public.cond_assembleia_opcoes_voto ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_assembleia_opcoes_gestao ON public.cond_assembleia_opcoes_voto;
CREATE POLICY cond_assembleia_opcoes_gestao ON public.cond_assembleia_opcoes_voto FOR ALL TO authenticated
  USING (pauta_id IN (SELECT p.id FROM public.cond_assembleia_pautas p JOIN public.cond_assembleias a ON a.id = p.assembleia_id WHERE public.app_is_master() OR a.condominio_id IN (SELECT public.cond_empresas_visiveis())))
  WITH CHECK (pauta_id IN (SELECT p.id FROM public.cond_assembleia_pautas p JOIN public.cond_assembleias a ON a.id = p.assembleia_id WHERE public.app_is_master() OR a.condominio_id IN (SELECT public.cond_empresas_visiveis())));

CREATE TABLE IF NOT EXISTS public.cond_procuracoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  assembleia_id uuid REFERENCES public.cond_assembleias(id) ON DELETE CASCADE,
  outorgante_unidade_id uuid NOT NULL REFERENCES public.cond_unidades(id) ON DELETE CASCADE,
  outorgado_nome text NOT NULL,
  outorgado_documento text,
  outorgado_unidade_id uuid REFERENCES public.cond_unidades(id) ON DELETE SET NULL,
  validade date,
  anexo_url text,
  status text NOT NULL DEFAULT 'valida' CHECK (status IN ('pendente','valida','recusada','revogada')),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_procuracoes TO authenticated;
GRANT ALL ON public.cond_procuracoes TO service_role;
ALTER TABLE public.cond_procuracoes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_procuracoes_gestao ON public.cond_procuracoes;
CREATE POLICY cond_procuracoes_gestao ON public.cond_procuracoes FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));

-- Presença: uma linha por unidade por assembleia.
CREATE TABLE IF NOT EXISTS public.cond_assembleia_presencas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assembleia_id uuid NOT NULL REFERENCES public.cond_assembleias(id) ON DELETE CASCADE,
  unidade_id uuid NOT NULL REFERENCES public.cond_unidades(id) ON DELETE CASCADE,
  pessoa_nome text,
  usuario_id uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
  is_procurador boolean NOT NULL DEFAULT false,
  procuracao_id uuid REFERENCES public.cond_procuracoes(id) ON DELETE SET NULL,
  procuracao_url text,
  adimplente boolean NOT NULL DEFAULT true,
  liberado_motivo text,
  liberado_por uuid,
  direito_voto boolean NOT NULL DEFAULT true,
  origem text NOT NULL DEFAULT 'presencial' CHECK (origem IN ('presencial','virtual')),
  registrado_por uuid DEFAULT auth.uid(),
  checkin_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assembleia_id, unidade_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_assembleia_presencas TO authenticated;
GRANT ALL ON public.cond_assembleia_presencas TO service_role;
ALTER TABLE public.cond_assembleia_presencas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_assembleia_presencas_gestao ON public.cond_assembleia_presencas;
CREATE POLICY cond_assembleia_presencas_gestao ON public.cond_assembleia_presencas FOR ALL TO authenticated
  USING (assembleia_id IN (SELECT a.id FROM public.cond_assembleias a WHERE public.app_is_master() OR a.condominio_id IN (SELECT public.cond_empresas_visiveis())))
  WITH CHECK (assembleia_id IN (SELECT a.id FROM public.cond_assembleias a WHERE public.app_is_master() OR a.condominio_id IN (SELECT public.cond_empresas_visiveis())));

-- Inadimplente não vota, salvo liberação justificada (Art. 1.335, III CC).
CREATE OR REPLACE FUNCTION public.cond_assembleia_presenca_regra()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.direito_voto := NEW.adimplente OR COALESCE(trim(NEW.liberado_motivo), '') <> '';
  IF NOT NEW.adimplente AND COALESCE(trim(NEW.liberado_motivo), '') <> '' AND NEW.liberado_por IS NULL THEN NEW.liberado_por := auth.uid(); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cond_assembleia_presenca_regra ON public.cond_assembleia_presencas;
CREATE TRIGGER cond_assembleia_presenca_regra BEFORE INSERT OR UPDATE ON public.cond_assembleia_presencas
  FOR EACH ROW EXECUTE FUNCTION public.cond_assembleia_presenca_regra();

-- Votos: imutáveis (só entram pela função de voto, ninguém altera ou apaga).
CREATE TABLE IF NOT EXISTS public.cond_assembleia_votos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assembleia_id uuid NOT NULL REFERENCES public.cond_assembleias(id) ON DELETE CASCADE,
  pauta_id uuid NOT NULL REFERENCES public.cond_assembleia_pautas(id) ON DELETE CASCADE,
  unidade_id uuid NOT NULL REFERENCES public.cond_unidades(id) ON DELETE CASCADE,
  opcao_id uuid NOT NULL REFERENCES public.cond_assembleia_opcoes_voto(id) ON DELETE CASCADE,
  peso_fracao numeric NOT NULL DEFAULT 0,
  usuario_id uuid,
  origem text NOT NULL DEFAULT 'app' CHECK (origem IN ('app','mesa')),
  ip text,
  user_agent text,
  hash_anterior text,
  hash_auditoria text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (pauta_id, unidade_id)
);
GRANT SELECT ON public.cond_assembleia_votos TO authenticated;
GRANT ALL ON public.cond_assembleia_votos TO service_role;
ALTER TABLE public.cond_assembleia_votos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_assembleia_votos_leitura ON public.cond_assembleia_votos;
CREATE POLICY cond_assembleia_votos_leitura ON public.cond_assembleia_votos FOR SELECT TO authenticated
  USING (assembleia_id IN (SELECT a.id FROM public.cond_assembleias a WHERE public.app_is_master() OR a.condominio_id IN (SELECT public.cond_empresas_visiveis())));
CREATE INDEX IF NOT EXISTS cond_assembleia_votos_pauta_idx ON public.cond_assembleia_votos(pauta_id);

-- Unidade que o usuário logado representa como titular (proprietário/procurador cadastrado).
CREATE OR REPLACE FUNCTION public.cond_assembleia_unidades_do_usuario(p_assembleia uuid)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT un.id
    FROM public.cond_assembleias a
    JOIN public.cond_unidades un ON un.condominio_id = a.condominio_id
    JOIN public.cond_unidades_vinculos v ON v.cond_unidade_id = un.id AND v.usuario_id = auth.uid()
   WHERE a.id = p_assembleia
     AND COALESCE(un.status, true) AND COALESCE(v.status, true) AND NOT COALESCE(v.arquivado, false)
     AND (v.data_fim IS NULL OR v.data_fim >= CURRENT_DATE)
     AND v.papel IN ('proprietario','preposto')
$$;

CREATE OR REPLACE FUNCTION public.cond_assembleia_eh_gestor(p_assembleia uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.app_is_master() OR EXISTS (SELECT 1 FROM public.cond_assembleias a WHERE a.id = p_assembleia AND a.condominio_id IN (SELECT public.cond_empresas_visiveis()))
$$;

-- Registrar voto (app do morador ou mesa). Calcula peso, IP, navegador e hash encadeado.
CREATE OR REPLACE FUNCTION public.cond_assembleia_votar(p_pauta uuid, p_opcao uuid, p_unidade uuid, p_user_agent text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.cond_assembleia_pautas; a public.cond_assembleias; pr public.cond_assembleia_presencas;
        v_peso numeric; v_ip text; v_ant text; v_hash text; v_origem text; v_agora timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO p FROM public.cond_assembleia_pautas WHERE id = p_pauta;
  IF NOT FOUND OR p.status <> 'em_votacao' THEN RAISE EXCEPTION 'Esta pauta não está em votação.'; END IF;
  SELECT * INTO a FROM public.cond_assembleias WHERE id = p.assembleia_id;
  IF a.status NOT IN ('em_andamento','sessao_permanente') THEN RAISE EXCEPTION 'A assembleia não está em sessão.'; END IF;
  IF a.status = 'sessao_permanente' AND a.sessao_ate IS NOT NULL AND a.sessao_ate < now() THEN RAISE EXCEPTION 'O prazo da sessão permanente terminou.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cond_assembleia_opcoes_voto WHERE id = p_opcao AND pauta_id = p_pauta) THEN RAISE EXCEPTION 'Opção inválida.'; END IF;
  IF public.cond_assembleia_eh_gestor(a.id) THEN v_origem := 'mesa';
  ELSIF p_unidade IN (SELECT public.cond_assembleia_unidades_do_usuario(a.id))
     OR EXISTS (SELECT 1 FROM public.cond_assembleia_presencas x WHERE x.assembleia_id = a.id AND x.unidade_id = p_unidade AND x.usuario_id = auth.uid()) THEN v_origem := 'app';
  ELSE RAISE EXCEPTION 'Você não representa esta unidade.'; END IF;
  SELECT * INTO pr FROM public.cond_assembleia_presencas WHERE assembleia_id = a.id AND unidade_id = p_unidade;
  IF NOT FOUND THEN RAISE EXCEPTION 'Faça o check-in da unidade antes de votar.'; END IF;
  IF NOT pr.direito_voto THEN RAISE EXCEPTION 'Unidade sem direito a voto (inadimplente). Participa como ouvinte.'; END IF;
  IF EXISTS (SELECT 1 FROM public.cond_assembleia_votos WHERE pauta_id = p_pauta AND unidade_id = p_unidade) THEN RAISE EXCEPTION 'Esta unidade já votou nesta pauta.'; END IF;
  SELECT CASE WHEN a.criterio_peso = 'unidade' THEN 1 ELSE COALESCE(fracao_ideal, 0) END INTO v_peso FROM public.cond_unidades WHERE id = p_unidade;
  BEGIN v_ip := split_part(COALESCE(current_setting('request.headers', true)::json->>'x-forwarded-for', ''), ',', 1); EXCEPTION WHEN others THEN v_ip := NULL; END;
  PERFORM pg_advisory_xact_lock(hashtext(a.id::text));
  SELECT hash_auditoria INTO v_ant FROM public.cond_assembleia_votos WHERE assembleia_id = a.id ORDER BY created_at DESC, id DESC LIMIT 1;
  v_hash := encode(sha256(convert_to(concat_ws('|', COALESCE(v_ant, 'GENESIS'), a.id, p_pauta, p_unidade, p_opcao, v_peso, auth.uid(), v_ip, p_user_agent, to_char(v_agora AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')), 'UTF8')), 'hex');
  INSERT INTO public.cond_assembleia_votos (assembleia_id, pauta_id, unidade_id, opcao_id, peso_fracao, usuario_id, origem, ip, user_agent, hash_anterior, hash_auditoria, created_at)
  VALUES (a.id, p_pauta, p_unidade, p_opcao, v_peso, auth.uid(), v_origem, NULLIF(v_ip, ''), left(p_user_agent, 400), v_ant, v_hash, v_agora);
  RETURN jsonb_build_object('hash', v_hash, 'em', v_agora);
END $$;

-- Check-in virtual do morador (titular) nas suas unidades.
CREATE OR REPLACE FUNCTION public.cond_assembleia_checkin(p_assembleia uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.cond_assembleias; n integer := 0; u uuid;
BEGIN
  SELECT * INTO a FROM public.cond_assembleias WHERE id = p_assembleia;
  IF NOT FOUND OR a.status NOT IN ('em_andamento','sessao_permanente') THEN RAISE EXCEPTION 'O check-in abre quando a assembleia começar.'; END IF;
  IF a.formato = 'presencial' THEN RAISE EXCEPTION 'Assembleia presencial: o check-in é feito na recepção.'; END IF;
  FOR u IN SELECT public.cond_assembleia_unidades_do_usuario(p_assembleia) LOOP
    INSERT INTO public.cond_assembleia_presencas (assembleia_id, unidade_id, usuario_id, pessoa_nome, origem, registrado_por)
    SELECT p_assembleia, u, auth.uid(), (SELECT nome FROM public.usuarios WHERE id = auth.uid()), 'virtual', auth.uid()
    ON CONFLICT (assembleia_id, unidade_id) DO NOTHING;
    n := n + 1;
  END LOOP;
  IF n = 0 THEN RAISE EXCEPTION 'Somente proprietários ou procuradores cadastrados participam da assembleia.'; END IF;
  RETURN n;
END $$;

-- Assembleias do condomínio para o morador (convocadas em diante), com pautas, opções e seus votos.
CREATE OR REPLACE FUNCTION public.cond_assembleias_minhas(p_condominio uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(jsonb_agg(x ORDER BY x->>'data_hora' DESC NULLS LAST), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'id', a.id, 'titulo', a.titulo, 'tipo', a.tipo, 'formato', a.formato, 'data_hora', a.data_hora, 'data_hora_2a', a.data_hora_2a,
      'local', a.local, 'link_video', a.link_video, 'edital', a.edital, 'status', a.status, 'sessao_ate', a.sessao_ate,
      'unidades', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', un.id, 'numero', un.numero,
                     'presente', pr.id IS NOT NULL, 'direito_voto', COALESCE(pr.direito_voto, false))), '[]'::jsonb)
                     FROM public.cond_unidades un LEFT JOIN public.cond_assembleia_presencas pr ON pr.assembleia_id = a.id AND pr.unidade_id = un.id
                    WHERE un.id IN (SELECT public.cond_assembleia_unidades_do_usuario(a.id))),
      'pautas', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'ordem', p.ordem, 'titulo', p.titulo, 'descricao', p.descricao, 'quorum', p.quorum, 'status', p.status,
                    'opcoes', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', o.id, 'descricao', o.descricao, 'tipo', o.tipo) ORDER BY o.ordem), '[]'::jsonb) FROM public.cond_assembleia_opcoes_voto o WHERE o.pauta_id = p.id),
                    'meus_votos', (SELECT COALESCE(jsonb_agg(jsonb_build_object('unidade_id', v.unidade_id, 'opcao_id', v.opcao_id, 'hash', v.hash_auditoria)), '[]'::jsonb)
                                     FROM public.cond_assembleia_votos v WHERE v.pauta_id = p.id AND v.unidade_id IN (SELECT public.cond_assembleia_unidades_do_usuario(a.id)))
                  ) ORDER BY p.ordem), '[]'::jsonb) FROM public.cond_assembleia_pautas p WHERE p.assembleia_id = a.id)
    ) AS x
      FROM public.cond_assembleias a
     WHERE a.condominio_id = p_condominio
       AND a.status IN ('convocada','em_andamento','sessao_permanente','finalizada')
       AND EXISTS (SELECT 1 FROM public.cond_assembleia_unidades_do_usuario(a.id))
  ) t
$$;

-- Resultado agregado (gestão, telão e morador participante). Nunca expõe quem votou.
CREATE OR REPLACE FUNCTION public.cond_assembleia_resultado(p_assembleia uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.cond_assembleias;
BEGIN
  SELECT * INTO a FROM public.cond_assembleias WHERE id = p_assembleia;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NOT public.cond_assembleia_eh_gestor(p_assembleia) AND NOT EXISTS (SELECT 1 FROM public.cond_assembleia_unidades_do_usuario(p_assembleia)) THEN
    RAISE EXCEPTION 'Sem acesso a esta assembleia.'; END IF;
  RETURN jsonb_build_object(
    'total_condominio', (SELECT CASE WHEN a.criterio_peso = 'unidade' THEN count(*)::numeric ELSE COALESCE(sum(fracao_ideal), 0) END FROM public.cond_unidades WHERE condominio_id = a.condominio_id AND COALESCE(status, true)),
    'unidades_total', (SELECT count(*) FROM public.cond_unidades WHERE condominio_id = a.condominio_id AND COALESCE(status, true)),
    'presentes', (SELECT count(*) FROM public.cond_assembleia_presencas WHERE assembleia_id = a.id),
    'presentes_peso', (SELECT COALESCE(sum(CASE WHEN a.criterio_peso = 'unidade' THEN 1 ELSE COALESCE(un.fracao_ideal, 0) END), 0) FROM public.cond_assembleia_presencas pr JOIN public.cond_unidades un ON un.id = pr.unidade_id WHERE pr.assembleia_id = a.id),
    'com_voto', (SELECT count(*) FROM public.cond_assembleia_presencas WHERE assembleia_id = a.id AND direito_voto),
    'pautas', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'ordem', p.ordem, 'titulo', p.titulo, 'quorum', p.quorum, 'status', p.status,
                 'opcoes', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', o.id, 'descricao', o.descricao, 'tipo', o.tipo,
                               'votos', (SELECT count(*) FROM public.cond_assembleia_votos v WHERE v.opcao_id = o.id),
                               'peso', (SELECT COALESCE(sum(peso_fracao), 0) FROM public.cond_assembleia_votos v WHERE v.opcao_id = o.id)) ORDER BY o.ordem), '[]'::jsonb)
                              FROM public.cond_assembleia_opcoes_voto o WHERE o.pauta_id = p.id)) ORDER BY p.ordem), '[]'::jsonb)
                 FROM public.cond_assembleia_pautas p WHERE p.assembleia_id = a.id)
  );
END $$;

REVOKE ALL ON FUNCTION public.cond_assembleia_unidades_do_usuario(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cond_assembleia_eh_gestor(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cond_assembleia_votar(uuid, uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cond_assembleia_checkin(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cond_assembleias_minhas(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cond_assembleia_resultado(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_unidades_do_usuario(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_eh_gestor(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_votar(uuid, uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_checkin(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cond_assembleias_minhas(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_resultado(uuid) TO authenticated;

-- Tempo real para o telão.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'cond_assembleia_votos') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.cond_assembleia_votos; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'cond_assembleia_pautas') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.cond_assembleia_pautas; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'cond_assembleia_presencas') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.cond_assembleia_presencas; END IF;
END $$;

-- Função filha: libera a seção por perfil (Criar/Alterar = conduzir; Ler = participar).
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Assembleias', '/condominios/assembleias', 'Gavel', false, 1, true, p.id
  FROM (SELECT id FROM public.funcoes WHERE path = '/condominios' AND funcoes_pai_id IS NULL LIMIT 1) p
 WHERE NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = '/condominios/assembleias');

COMMIT;
NOTIFY pgrst, 'reload schema';
