-- AtendeAI · Condomínios · Enquetes & Pesquisas
-- Rascunho/ativa/encerrada/cancelada, público segmentado (torre, papel, gênero, idade, residentes),
-- voto aberto ou secreto, 1 voto por pessoa ou por unidade, resultados agregados.
-- Seguro para rodar mais de uma vez. Rode no SQL Editor.
BEGIN;

CREATE TABLE IF NOT EXISTS public.cond_enquetes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  titulo text NOT NULL,
  descricao text,
  status text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','ativa','encerrada','cancelada')),
  inicio_em timestamptz,
  fim_em timestamptz,
  voto_secreto boolean NOT NULL DEFAULT false,
  voto_por text NOT NULL DEFAULT 'pessoa' CHECK (voto_por IN ('pessoa','unidade')),
  mostrar_resultado text NOT NULL DEFAULT 'apos_votar' CHECK (mostrar_resultado IN ('apos_votar','apos_encerrar','nunca')),
  publico jsonb NOT NULL DEFAULT '{}'::jsonb,
  criado_por uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_enquetes TO authenticated;
GRANT ALL ON public.cond_enquetes TO service_role;
ALTER TABLE public.cond_enquetes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_enquetes_gestao ON public.cond_enquetes;
CREATE POLICY cond_enquetes_gestao ON public.cond_enquetes FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));
CREATE INDEX IF NOT EXISTS cond_enquetes_cond_idx ON public.cond_enquetes(condominio_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.cond_enquetes_perguntas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enquete_id uuid NOT NULL REFERENCES public.cond_enquetes(id) ON DELETE CASCADE,
  ordem integer NOT NULL DEFAULT 0,
  texto text NOT NULL,
  tipo text NOT NULL DEFAULT 'unica' CHECK (tipo IN ('unica','multipla','escala','texto')),
  obrigatoria boolean NOT NULL DEFAULT true,
  opcoes jsonb NOT NULL DEFAULT '[]'::jsonb
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_enquetes_perguntas TO authenticated;
GRANT ALL ON public.cond_enquetes_perguntas TO service_role;
ALTER TABLE public.cond_enquetes_perguntas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_enquetes_perguntas_gestao ON public.cond_enquetes_perguntas;
CREATE POLICY cond_enquetes_perguntas_gestao ON public.cond_enquetes_perguntas FOR ALL TO authenticated
  USING (enquete_id IN (SELECT e.id FROM public.cond_enquetes e WHERE public.app_is_master() OR e.condominio_id IN (SELECT public.cond_empresas_visiveis())))
  WITH CHECK (enquete_id IN (SELECT e.id FROM public.cond_enquetes e WHERE public.app_is_master() OR e.condominio_id IN (SELECT public.cond_empresas_visiveis())));
CREATE INDEX IF NOT EXISTS cond_enquetes_perguntas_enq_idx ON public.cond_enquetes_perguntas(enquete_id, ordem);

-- Quem já participou (impede voto duplo, mesmo no voto secreto).
CREATE TABLE IF NOT EXISTS public.cond_enquetes_participacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enquete_id uuid NOT NULL REFERENCES public.cond_enquetes(id) ON DELETE CASCADE,
  usuario_id uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE CASCADE,
  cond_unidade_id uuid REFERENCES public.cond_unidades(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (enquete_id, usuario_id)
);
GRANT SELECT ON public.cond_enquetes_participacoes TO authenticated;
GRANT ALL ON public.cond_enquetes_participacoes TO service_role;
ALTER TABLE public.cond_enquetes_participacoes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_enquetes_part_leitura ON public.cond_enquetes_participacoes;
CREATE POLICY cond_enquetes_part_leitura ON public.cond_enquetes_participacoes FOR SELECT TO authenticated
  USING (usuario_id = auth.uid() OR enquete_id IN (SELECT e.id FROM public.cond_enquetes e WHERE public.app_is_master() OR e.condominio_id IN (SELECT public.cond_empresas_visiveis())));

-- Votos: no voto secreto ficam sem usuário e sem unidade.
CREATE TABLE IF NOT EXISTS public.cond_enquetes_votos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enquete_id uuid NOT NULL REFERENCES public.cond_enquetes(id) ON DELETE CASCADE,
  pergunta_id uuid NOT NULL REFERENCES public.cond_enquetes_perguntas(id) ON DELETE CASCADE,
  usuario_id uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
  cond_unidade_id uuid REFERENCES public.cond_unidades(id) ON DELETE SET NULL,
  opcoes text[],
  nota integer CHECK (nota IS NULL OR nota BETWEEN 1 AND 5),
  texto text,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.cond_enquetes_votos TO authenticated;
GRANT ALL ON public.cond_enquetes_votos TO service_role;
ALTER TABLE public.cond_enquetes_votos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_enquetes_votos_gestao ON public.cond_enquetes_votos;
CREATE POLICY cond_enquetes_votos_gestao ON public.cond_enquetes_votos FOR SELECT TO authenticated
  USING (enquete_id IN (SELECT e.id FROM public.cond_enquetes e WHERE public.app_is_master() OR e.condominio_id IN (SELECT public.cond_empresas_visiveis())));
CREATE INDEX IF NOT EXISTS cond_enquetes_votos_enq_idx ON public.cond_enquetes_votos(enquete_id, pergunta_id);

-- Status efetivo (ativa com prazo vencido = encerrada)
CREATE OR REPLACE FUNCTION public.cond_enquete_status(e public.cond_enquetes)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN e.status = 'ativa' AND e.fim_em IS NOT NULL AND e.fim_em <= now() THEN 'encerrada'
              WHEN e.status = 'ativa' AND e.inicio_em IS NOT NULL AND e.inicio_em > now() THEN 'agendada'
              ELSE e.status END
$$;

-- Vínculo (unidade) pelo qual o usuário pode votar; NULL = fora do público. Espelha src/lib/enquetes.ts.
CREATE OR REPLACE FUNCTION public.cond_enquete_vinculo(p_enquete uuid, p_usuario uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT un.id
    FROM public.cond_enquetes e
    JOIN public.cond_unidades un ON un.condominio_id = e.condominio_id
    JOIN public.cond_unidades_vinculos v ON v.cond_unidade_id = un.id AND v.usuario_id = p_usuario
    JOIN public.usuarios u ON u.id = v.usuario_id
   WHERE e.id = p_enquete
     AND COALESCE(un.status, true) AND COALESCE(v.status, true)
     AND (v.data_fim IS NULL OR v.data_fim >= CURRENT_DATE)
     AND NOT COALESCE(v.arquivado, false)
     AND v.papel IN ('proprietario','inquilino','familiar','preposto')
     AND (NOT COALESCE((e.publico->>'apenas_residentes')::boolean, false) OR COALESCE(v.is_residente, false))
     AND (jsonb_array_length(COALESCE(e.publico->'blocos','[]')) = 0 OR un.cond_bloco_id::text IN (SELECT jsonb_array_elements_text(e.publico->'blocos')))
     AND (jsonb_array_length(COALESCE(e.publico->'papeis','[]')) = 0 OR v.papel IN (SELECT jsonb_array_elements_text(e.publico->'papeis')))
     AND (jsonb_array_length(COALESCE(e.publico->'generos','[]')) = 0 OR u.genero IN (SELECT jsonb_array_elements_text(e.publico->'generos')))
     AND (e.publico->>'idade_min' IS NULL OR (u.data_nascimento IS NOT NULL AND date_part('year', age(CURRENT_DATE, u.data_nascimento::date)) >= (e.publico->>'idade_min')::int))
     AND (e.publico->>'idade_max' IS NULL OR (u.data_nascimento IS NOT NULL AND date_part('year', age(CURRENT_DATE, u.data_nascimento::date)) <= (e.publico->>'idade_max')::int))
   ORDER BY (v.papel = 'proprietario') DESC
   LIMIT 1
$$;

-- Enquetes do condomínio para o morador logado (ativas/encerradas em que está no público).
CREATE OR REPLACE FUNCTION public.cond_enquetes_minhas(p_condominio uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(jsonb_agg(x ORDER BY x->>'created_at' DESC), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'id', e.id, 'titulo', e.titulo, 'descricao', e.descricao, 'status', public.cond_enquete_status(e),
      'fim_em', e.fim_em, 'voto_secreto', e.voto_secreto, 'voto_por', e.voto_por, 'mostrar_resultado', e.mostrar_resultado,
      'created_at', e.created_at,
      'ja_respondeu', EXISTS (SELECT 1 FROM public.cond_enquetes_participacoes p WHERE p.enquete_id = e.id AND p.usuario_id = auth.uid()),
      'unidade_respondeu', e.voto_por = 'unidade' AND EXISTS (SELECT 1 FROM public.cond_enquetes_participacoes p WHERE p.enquete_id = e.id AND p.cond_unidade_id = public.cond_enquete_vinculo(e.id, auth.uid())),
      'perguntas', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', q.id, 'ordem', q.ordem, 'texto', q.texto, 'tipo', q.tipo, 'obrigatoria', q.obrigatoria, 'opcoes', q.opcoes) ORDER BY q.ordem), '[]'::jsonb)
                      FROM public.cond_enquetes_perguntas q WHERE q.enquete_id = e.id)
    ) AS x
      FROM public.cond_enquetes e
     WHERE e.condominio_id = p_condominio
       AND public.cond_enquete_status(e) IN ('ativa','encerrada')
       AND public.cond_enquete_vinculo(e.id, auth.uid()) IS NOT NULL
  ) t
$$;

-- Registrar respostas: [{pergunta_id, opcoes[], nota, texto}]
CREATE OR REPLACE FUNCTION public.cond_enquete_votar(p_enquete uuid, p_respostas jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e public.cond_enquetes; v_unid uuid; r jsonb; q public.cond_enquetes_perguntas;
BEGIN
  SELECT * INTO e FROM public.cond_enquetes WHERE id = p_enquete;
  IF NOT FOUND OR public.cond_enquete_status(e) <> 'ativa' THEN RAISE EXCEPTION 'Esta enquete não está aberta para votação.'; END IF;
  v_unid := public.cond_enquete_vinculo(p_enquete, auth.uid());
  IF v_unid IS NULL THEN RAISE EXCEPTION 'Você não faz parte do público desta enquete.'; END IF;
  IF EXISTS (SELECT 1 FROM public.cond_enquetes_participacoes WHERE enquete_id = p_enquete AND usuario_id = auth.uid()) THEN
    RAISE EXCEPTION 'Você já respondeu esta enquete.'; END IF;
  IF e.voto_por = 'unidade' AND EXISTS (SELECT 1 FROM public.cond_enquetes_participacoes WHERE enquete_id = p_enquete AND cond_unidade_id = v_unid) THEN
    RAISE EXCEPTION 'Sua unidade já votou nesta enquete.'; END IF;
  INSERT INTO public.cond_enquetes_participacoes (enquete_id, usuario_id, cond_unidade_id) VALUES (p_enquete, auth.uid(), v_unid);
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(p_respostas, '[]'::jsonb)) LOOP
    SELECT * INTO q FROM public.cond_enquetes_perguntas WHERE id = (r->>'pergunta_id')::uuid AND enquete_id = p_enquete;
    IF NOT FOUND THEN CONTINUE; END IF;
    IF q.tipo = 'unica' AND jsonb_array_length(COALESCE(r->'opcoes','[]')) > 1 THEN RAISE EXCEPTION 'Escolha apenas uma opção.'; END IF;
    INSERT INTO public.cond_enquetes_votos (enquete_id, pergunta_id, usuario_id, cond_unidade_id, opcoes, nota, texto)
    VALUES (p_enquete, q.id,
      CASE WHEN e.voto_secreto THEN NULL ELSE auth.uid() END,
      CASE WHEN e.voto_secreto THEN NULL ELSE v_unid END,
      CASE WHEN q.tipo IN ('unica','multipla') THEN ARRAY(SELECT jsonb_array_elements_text(COALESCE(r->'opcoes','[]'))) END,
      CASE WHEN q.tipo = 'escala' THEN NULLIF(r->>'nota','')::int END,
      CASE WHEN q.tipo = 'texto' THEN NULLIF(trim(r->>'texto'),'') END);
  END LOOP;
END $$;

-- Resultado para o morador (respeita mostrar_resultado; nunca expõe votantes do voto secreto).
CREATE OR REPLACE FUNCTION public.cond_enquete_resultado(p_enquete uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE e public.cond_enquetes; v_gestor boolean; v_votou boolean;
BEGIN
  SELECT * INTO e FROM public.cond_enquetes WHERE id = p_enquete;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_gestor := public.app_is_master() OR e.condominio_id IN (SELECT public.cond_empresas_visiveis());
  v_votou := EXISTS (SELECT 1 FROM public.cond_enquetes_participacoes WHERE enquete_id = p_enquete AND usuario_id = auth.uid());
  IF NOT v_gestor THEN
    IF public.cond_enquete_vinculo(p_enquete, auth.uid()) IS NULL THEN RETURN NULL; END IF;
    IF e.mostrar_resultado = 'nunca'
       OR (e.mostrar_resultado = 'apos_encerrar' AND public.cond_enquete_status(e) <> 'encerrada')
       OR (e.mostrar_resultado = 'apos_votar' AND NOT v_votou AND public.cond_enquete_status(e) <> 'encerrada') THEN
      RETURN jsonb_build_object('oculto', true);
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'participantes', (SELECT count(*) FROM public.cond_enquetes_participacoes WHERE enquete_id = p_enquete),
    'votos', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'pergunta_id', vt.pergunta_id, 'opcoes', vt.opcoes, 'nota', vt.nota,
        'texto', CASE WHEN v_gestor THEN vt.texto END,
        'nome', CASE WHEN NOT e.voto_secreto THEN u.nome END,
        'unidade', CASE WHEN NOT e.voto_secreto THEN concat_ws(' · ', b.nome, un.numero) END)), '[]'::jsonb)
      FROM public.cond_enquetes_votos vt
      LEFT JOIN public.usuarios u ON u.id = vt.usuario_id
      LEFT JOIN public.cond_unidades un ON un.id = vt.cond_unidade_id
      LEFT JOIN public.cond_blocos b ON b.id = un.cond_bloco_id
     WHERE vt.enquete_id = p_enquete));
END $$;

-- Tamanho do público (gestão): quantas pessoas podem votar.
CREATE OR REPLACE FUNCTION public.cond_enquete_publico_total(p_enquete uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(DISTINCT v.usuario_id)::int
    FROM public.cond_enquetes e
    JOIN public.cond_unidades un ON un.condominio_id = e.condominio_id
    JOIN public.cond_unidades_vinculos v ON v.cond_unidade_id = un.id
   WHERE e.id = p_enquete
     AND (public.app_is_master() OR e.condominio_id IN (SELECT public.cond_empresas_visiveis()))
     AND public.cond_enquete_vinculo(e.id, v.usuario_id) IS NOT NULL
$$;

REVOKE ALL ON FUNCTION public.cond_enquete_vinculo(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cond_enquetes_minhas(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cond_enquete_votar(uuid, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cond_enquete_resultado(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cond_enquete_publico_total(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cond_enquete_vinculo(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cond_enquetes_minhas(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cond_enquete_votar(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cond_enquete_resultado(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cond_enquete_publico_total(uuid) TO authenticated;

-- Função filha: libera a seção por perfil (Criar = criar/editar enquetes; Ler = responder).
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Enquetes & Pesquisas', '/condominios/enquetes', 'Vote', false, 8, true, p.id
  FROM (SELECT id FROM public.funcoes WHERE path = '/condominios' AND funcoes_pai_id IS NULL LIMIT 1) p
 WHERE NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = '/condominios/enquetes');

COMMIT;
NOTIFY pgrst, 'reload schema';
