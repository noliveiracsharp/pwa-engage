-- Assembleias: correções do documento de testes e procurações híbridas.
-- Execute INTEIRO após os scripts-base de Assembleias, Debate, Múltipla Escolha
-- e conectcon-atendimentos-sindico-vinculo.sql. Reaplicável; não altera votos existentes.
-- Antes de publicar: testar com um síndico, um morador e um procurador no banco próprio.
BEGIN;
DO $$ BEGIN
 IF to_regprocedure('public.cond_atend_eh_gestor(uuid)') IS NULL THEN
  RAISE EXCEPTION 'Instale conectcon-atendimentos-sindico-vinculo.sql antes deste script.';
 END IF;
END $$;

-- Resolve o cadastro existente sem criar contas nem confiar em nomes enviados pelo navegador.
CREATE OR REPLACE FUNCTION public.cond_assembleia_usuario()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT u.id FROM usuarios u WHERE auth.uid() IS NOT NULL AND
 (u.id=auth.uid() OR lower(u.email)=lower(auth.jwt()->>'email'))
 ORDER BY (u.id=auth.uid()) DESC, u.id LIMIT 1;
$$;
CREATE OR REPLACE FUNCTION public.cond_assembleia_titular(p_unidade uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM cond_unidades_vinculos v JOIN cond_unidades un ON un.id=v.cond_unidade_id
 WHERE un.id=p_unidade AND coalesce(un.status,true) AND v.usuario_id=cond_assembleia_usuario()
 AND v.papel IN ('proprietario','preposto') AND coalesce(v.status,true) AND NOT coalesce(v.arquivado,false)
 AND (v.data_fim IS NULL OR v.data_fim>=current_date));
$$;
-- Gestão real + permissão específica, sem promover um morador por pertencer à empresa do condomínio.
CREATE OR REPLACE FUNCTION public.cond_assembleia_pode_gerir(p_condominio uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT auth.uid() IS NOT NULL AND (
 coalesce(public.app_is_master(),false) OR EXISTS(SELECT 1 FROM cond_unidades_vinculos v JOIN cond_unidades un ON un.id=v.cond_unidade_id
 WHERE un.condominio_id=p_condominio AND v.usuario_id=cond_assembleia_usuario()
 AND v.funcao_condominio IN ('sindico','subsindico') AND coalesce(v.status,true) AND NOT coalesce(v.arquivado,false)
 AND coalesce(to_jsonb(v)->>'status_conexao','ativo')='ativo' AND (v.data_fim IS NULL OR v.data_fim>=current_date))
 OR (coalesce(public.cond_atend_eh_gestor(p_condominio),false) AND EXISTS(
 SELECT 1 FROM usuarios u JOIN menu m ON m.perfil_id=u.perfil_id
 JOIN funcoes f ON f.id::text=coalesce(to_jsonb(m)->>'funcoes_id',to_jsonb(m)->>'funcao_id')
 WHERE u.id=cond_assembleia_usuario() AND f.path='/condominios/assembleias'
 AND coalesce((to_jsonb(m)->>'status')::boolean,true)
 AND (coalesce((to_jsonb(m)->>'can_update')::boolean,false) OR coalesce((to_jsonb(m)->>'can_create')::boolean,false))))) ;
$$;
CREATE OR REPLACE FUNCTION public.cond_assembleia_eh_gestor(p_assembleia uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT coalesce((SELECT cond_assembleia_pode_gerir(a.condominio_id) FROM cond_assembleias a WHERE a.id=p_assembleia),false);
$$;

ALTER TABLE cond_procuracoes
 ADD COLUMN IF NOT EXISTS outorgado_usuario_id uuid REFERENCES public.usuarios(id),
 ADD COLUMN IF NOT EXISTS solicitado_por uuid REFERENCES public.usuarios(id),
 ADD COLUMN IF NOT EXISTS decidido_por uuid REFERENCES public.usuarios(id),
 ADD COLUMN IF NOT EXISTS decidido_em timestamptz,
 ADD COLUMN IF NOT EXISTS motivo text,
 ADD COLUMN IF NOT EXISTS adimplente_confirmada boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS liberacao_motivo text;
CREATE INDEX IF NOT EXISTS cond_proc_assembleia_unidade_idx ON cond_procuracoes(assembleia_id,outorgante_unidade_id,status);
CREATE INDEX IF NOT EXISTS cond_proc_usuario_idx ON cond_procuracoes(outorgado_usuario_id,assembleia_id);
CREATE INDEX IF NOT EXISTS cond_proc_solicitante_idx ON cond_procuracoes(solicitado_por);
CREATE INDEX IF NOT EXISTS cond_proc_decisor_idx ON cond_procuracoes(decidido_por);
ALTER TABLE cond_assembleia_votos ADD COLUMN IF NOT EXISTS procuracao_id uuid REFERENCES cond_procuracoes(id),
 ADD COLUMN IF NOT EXISTS representante_nome text;
CREATE INDEX IF NOT EXISTS cond_votos_proc_idx ON cond_assembleia_votos(procuracao_id);

-- Fechar acessos diretos permissivos existentes, preservando contratos de leitura da gestão.
DROP POLICY IF EXISTS cond_assembleias_gestao ON cond_assembleias;
CREATE POLICY cond_assembleias_gestao ON cond_assembleias FOR ALL TO authenticated
 USING(cond_assembleia_pode_gerir(condominio_id)) WITH CHECK(cond_assembleia_pode_gerir(condominio_id));
DROP POLICY IF EXISTS cond_assembleia_pautas_gestao ON cond_assembleia_pautas;
CREATE POLICY cond_assembleia_pautas_gestao ON cond_assembleia_pautas FOR ALL TO authenticated
 USING(cond_assembleia_eh_gestor(assembleia_id)) WITH CHECK(cond_assembleia_eh_gestor(assembleia_id));
DROP POLICY IF EXISTS cond_assembleia_opcoes_gestao ON cond_assembleia_opcoes_voto;
CREATE POLICY cond_assembleia_opcoes_gestao ON cond_assembleia_opcoes_voto FOR ALL TO authenticated
 USING(EXISTS(SELECT 1 FROM cond_assembleia_pautas p WHERE p.id=pauta_id AND cond_assembleia_eh_gestor(p.assembleia_id)))
 WITH CHECK(EXISTS(SELECT 1 FROM cond_assembleia_pautas p WHERE p.id=pauta_id AND cond_assembleia_eh_gestor(p.assembleia_id)));
DROP POLICY IF EXISTS assembleia_opcoes_estrita ON cond_assembleia_opcoes_voto;
CREATE POLICY assembleia_opcoes_estrita ON cond_assembleia_opcoes_voto AS RESTRICTIVE FOR ALL TO authenticated
 USING(EXISTS(SELECT 1 FROM cond_assembleia_pautas p WHERE p.id=pauta_id AND cond_assembleia_eh_gestor(p.assembleia_id)))
 WITH CHECK(EXISTS(SELECT 1 FROM cond_assembleia_pautas p WHERE p.id=pauta_id AND cond_assembleia_eh_gestor(p.assembleia_id)));
DROP POLICY IF EXISTS cond_assembleia_presencas_gestao ON cond_assembleia_presencas;
CREATE POLICY cond_assembleia_presencas_gestao ON cond_assembleia_presencas FOR ALL TO authenticated
 USING(cond_assembleia_eh_gestor(assembleia_id)) WITH CHECK(cond_assembleia_eh_gestor(assembleia_id));
DROP POLICY IF EXISTS cond_assembleia_votos_leitura ON cond_assembleia_votos;
CREATE POLICY cond_assembleia_votos_leitura ON cond_assembleia_votos FOR SELECT TO authenticated USING(cond_assembleia_eh_gestor(assembleia_id));
DROP POLICY IF EXISTS cond_procuracoes_gestao ON cond_procuracoes;
REVOKE ALL ON cond_procuracoes FROM anon, authenticated;
GRANT SELECT ON cond_procuracoes TO authenticated;
GRANT ALL ON cond_procuracoes TO service_role;
CREATE POLICY cond_procuracoes_gestao ON cond_procuracoes FOR SELECT TO authenticated USING(cond_assembleia_pode_gerir(condominio_id));

-- Restrições adicionais prevalecem mesmo se houver outra política legada permissiva.
DROP POLICY IF EXISTS assembleia_gestao_estrita ON cond_assembleias;
CREATE POLICY assembleia_gestao_estrita ON cond_assembleias AS RESTRICTIVE FOR ALL TO authenticated USING(cond_assembleia_pode_gerir(condominio_id)) WITH CHECK(cond_assembleia_pode_gerir(condominio_id));
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['cond_assembleia_pautas','cond_assembleia_presencas','cond_assembleia_votos'] LOOP
 EXECUTE format('DROP POLICY IF EXISTS assembleia_gestao_estrita ON %I',t);
 EXECUTE format('CREATE POLICY assembleia_gestao_estrita ON %I AS RESTRICTIVE FOR ALL TO authenticated USING(cond_assembleia_eh_gestor(assembleia_id)) WITH CHECK(cond_assembleia_eh_gestor(assembleia_id))',t);
END LOOP; END $$;

CREATE OR REPLACE FUNCTION public.cond_procuracao_ativa(p_assembleia uuid,p_unidade uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT p.id FROM cond_procuracoes p WHERE p.assembleia_id=p_assembleia AND p.outorgante_unidade_id=p_unidade
 AND p.status='valida' AND (p.validade IS NULL OR p.validade>=current_date)
 ORDER BY p.decidido_em DESC NULLS LAST,p.id LIMIT 1;
$$;
CREATE OR REPLACE FUNCTION public.cond_assembleia_unidades_do_usuario(p_assembleia uuid)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT un.id FROM cond_unidades un JOIN cond_assembleias a ON a.condominio_id=un.condominio_id
 WHERE a.id=p_assembleia AND coalesce(un.status,true) AND (
 (cond_assembleia_titular(un.id) AND cond_procuracao_ativa(a.id,un.id) IS NULL)
 OR EXISTS(SELECT 1 FROM cond_procuracoes pr WHERE pr.id=cond_procuracao_ativa(a.id,un.id)
 AND pr.outorgado_usuario_id=cond_assembleia_usuario()));
$$;

CREATE OR REPLACE FUNCTION public.cond_procuracoes_apoio(p_assembleia uuid,p_gestao boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE c uuid;
BEGIN
 SELECT condominio_id INTO c FROM cond_assembleias WHERE id=p_assembleia;
 IF c IS NULL OR auth.uid() IS NULL THEN RAISE EXCEPTION 'Sem acesso à assembleia.'; END IF;
 IF p_gestao AND NOT cond_assembleia_eh_gestor(p_assembleia) THEN RAISE EXCEPTION 'Somente a gestão credencia procurações.'; END IF;
 IF NOT p_gestao AND NOT EXISTS(SELECT 1 FROM cond_unidades u WHERE u.condominio_id=c AND cond_assembleia_titular(u.id)) THEN RAISE EXCEPTION 'Sem unidade autorizada.'; END IF;
 RETURN jsonb_build_object('unidades',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',u.id,'nome',concat_ws(' · ',b.nome,'Unidade '||u.numero)) ORDER BY u.numero),'[]'::jsonb)
 FROM cond_unidades u LEFT JOIN cond_blocos b ON b.id=u.cond_bloco_id WHERE u.condominio_id=c AND coalesce(u.status,true) AND (p_gestao OR EXISTS(SELECT 1 FROM cond_unidades_vinculos v WHERE v.cond_unidade_id=u.id AND v.usuario_id=cond_assembleia_usuario() AND v.papel='proprietario' AND coalesce(v.status,true) AND NOT coalesce(v.arquivado,false) AND (v.data_fim IS NULL OR v.data_fim>=current_date)))),
 'procuradores',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'nome',x.nome) ORDER BY x.nome),'[]'::jsonb)
 FROM (SELECT DISTINCT us.id,us.nome FROM usuarios us JOIN cond_unidades_vinculos v ON v.usuario_id=us.id
 JOIN cond_unidades un ON un.id=v.cond_unidade_id WHERE un.condominio_id=c AND coalesce(v.status,true) AND NOT coalesce(v.arquivado,false)
 AND (v.data_fim IS NULL OR v.data_fim>=current_date)) x));
END $$;
CREATE OR REPLACE FUNCTION public.cond_procuracoes_listar(p_assembleia uuid,p_gestao boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF auth.uid() IS NULL OR (p_gestao AND NOT cond_assembleia_eh_gestor(p_assembleia)) THEN RAISE EXCEPTION 'Sem acesso às procurações.'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'unidade','Unidade '||u.numero,'outorgado_nome',p.outorgado_nome,
 'outorgado_usuario_id',p.outorgado_usuario_id,'status',p.status,'anexo_url',p.anexo_url,'validade',p.validade,'motivo',p.motivo,
 'pode_revogar',p_gestao OR cond_assembleia_titular(p.outorgante_unidade_id)) ORDER BY p.created_at DESC),'[]'::jsonb)
 FROM cond_procuracoes p JOIN cond_unidades u ON u.id=p.outorgante_unidade_id WHERE p.assembleia_id=p_assembleia
 AND (p_gestao OR cond_assembleia_titular(u.id) OR p.outorgado_usuario_id=cond_assembleia_usuario()));
END $$;
CREATE OR REPLACE FUNCTION public.cond_procuracao_solicitar(p_assembleia uuid,p_unidade uuid,p_usuario uuid,p_nome text,p_documento text,p_anexo text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE a cond_assembleias; id_novo uuid; nome text;
BEGIN
 a := (SELECT t FROM cond_assembleias t WHERE t.id=p_assembleia);
 IF auth.uid() IS NULL OR a.id IS NULL OR a.status NOT IN ('convocada','em_andamento','sessao_permanente') THEN RAISE EXCEPTION 'Credenciamento indisponível nesta assembleia.'; END IF;
 IF NOT EXISTS(SELECT 1 FROM cond_unidades un WHERE un.id=p_unidade AND un.condominio_id=a.condominio_id AND coalesce(un.status,true)) THEN RAISE EXCEPTION 'Unidade inválida.'; END IF;
 IF NOT cond_assembleia_eh_gestor(a.id) AND NOT (cond_assembleia_titular(p_unidade) AND EXISTS(SELECT 1 FROM cond_unidades_vinculos v WHERE v.cond_unidade_id=p_unidade AND v.usuario_id=cond_assembleia_usuario() AND v.papel='proprietario')) THEN RAISE EXCEPTION 'Você não representa esta unidade.'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext(a.id::text));
 a := (SELECT t FROM cond_assembleias t WHERE t.id=p_assembleia);
 IF a.status NOT IN ('convocada','em_andamento','sessao_permanente') THEN RAISE EXCEPTION 'Credenciamento indisponível.'; END IF;
 IF a.status='sessao_permanente' AND a.sessao_ate<now() THEN RAISE EXCEPTION 'Sessão permanente encerrada.'; END IF;
 IF EXISTS(SELECT 1 FROM cond_procuracoes WHERE assembleia_id=a.id AND outorgante_unidade_id=p_unidade AND status IN ('pendente','valida')) THEN RAISE EXCEPTION 'Esta unidade já tem procuração pendente ou aprovada. Revogue a anterior antes de substituir.'; END IF;
 IF EXISTS(SELECT 1 FROM cond_assembleia_votos WHERE assembleia_id=a.id AND unidade_id=p_unidade) THEN RAISE EXCEPTION 'Esta unidade já votou. Não é possível mudar sua representação nesta assembleia.'; END IF;
 IF p_usuario=cond_assembleia_usuario() AND cond_assembleia_titular(p_unidade) THEN RAISE EXCEPTION 'O titular não precisa de procuração para representar a própria unidade.'; END IF;
 IF p_usuario IS NOT NULL THEN
  SELECT us.nome INTO nome FROM usuarios us WHERE us.id=p_usuario AND EXISTS(SELECT 1 FROM cond_unidades_vinculos v JOIN cond_unidades un ON un.id=v.cond_unidade_id
  WHERE v.usuario_id=us.id AND un.condominio_id=a.condominio_id AND coalesce(v.status,true) AND NOT coalesce(v.arquivado,false) AND (v.data_fim IS NULL OR v.data_fim>=current_date));
  IF nome IS NULL THEN RAISE EXCEPTION 'Procurador sem vínculo ativo neste condomínio.'; END IF;
  p_documento := (SELECT to_jsonb(us)->>'cpf' FROM usuarios us WHERE us.id=p_usuario);
 ELSE
  nome:=nullif(btrim(p_nome),'');
  IF nome IS NULL OR nullif(btrim(p_documento),'') IS NULL THEN RAISE EXCEPTION 'Informe nome e documento do procurador externo.'; END IF;
 END IF;
 IF p_anexo IS NULL OR split_part(p_anexo,'/',1)<>a.id::text OR split_part(p_anexo,'/',2)<>p_unidade::text
 OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='assembleias-procuracoes' AND name=p_anexo) THEN RAISE EXCEPTION 'Anexe o documento da procuração.'; END IF;
 INSERT INTO cond_procuracoes(condominio_id,assembleia_id,outorgante_unidade_id,outorgado_nome,outorgado_documento,outorgado_usuario_id,anexo_url,status,solicitado_por)
 VALUES(a.condominio_id,a.id,p_unidade,left(nome,200),left(p_documento,30),p_usuario,p_anexo,'pendente',cond_assembleia_usuario()) RETURNING id INTO id_novo;
 RETURN id_novo;
END $$;
CREATE OR REPLACE FUNCTION public.cond_procuracao_decidir(p_id uuid,p_acao text,p_motivo text DEFAULT NULL,p_adimplente boolean DEFAULT false,p_presente boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p cond_procuracoes; a cond_assembleias; n integer;
BEGIN
 p := (SELECT t FROM cond_procuracoes t WHERE t.id=p_id);
 IF p.id IS NULL OR auth.uid() IS NULL THEN RAISE EXCEPTION 'Procuração não encontrada.'; END IF;
 a := (SELECT t FROM cond_assembleias t WHERE t.id=p.assembleia_id);
 PERFORM pg_advisory_xact_lock(hashtext(a.id::text));
 a := (SELECT t FROM cond_assembleias t WHERE t.id=p.assembleia_id);
 p := (SELECT t FROM cond_procuracoes t WHERE t.id=p_id);
 IF a.status='sessao_permanente' AND a.sessao_ate<now() THEN RAISE EXCEPTION 'Sessão permanente encerrada.'; END IF;
 IF a.status NOT IN ('convocada','em_andamento','sessao_permanente') THEN RAISE EXCEPTION 'Assembleia encerrada ou não convocada.'; END IF;
 IF NOT cond_assembleia_eh_gestor(a.id) AND NOT(p_acao='revogar' AND cond_assembleia_titular(p.outorgante_unidade_id)) THEN RAISE EXCEPTION 'Sem permissão para decidir esta procuração.'; END IF;
 IF p_acao='aprovar' THEN
  IF p.status<>'pendente' THEN RAISE EXCEPTION 'Somente procurações pendentes podem ser aprovadas.'; END IF;
  IF p.validade IS NOT NULL AND p.validade<current_date THEN RAISE EXCEPTION 'Procuração vencida.'; END IF;
  IF EXISTS(SELECT 1 FROM cond_assembleia_presencas pr WHERE pr.assembleia_id=a.id AND pr.unidade_id=p.outorgante_unidade_id) THEN RAISE EXCEPTION 'A unidade já possui presença. A mesa deve conferir e desfazer o check-in antes de aprovar.'; END IF;
  IF EXISTS(SELECT 1 FROM cond_assembleia_votos WHERE assembleia_id=a.id AND unidade_id=p.outorgante_unidade_id) THEN RAISE EXCEPTION 'Esta unidade já votou. Não é possível mudar a representação.'; END IF;
  SELECT count(*) INTO n FROM cond_procuracoes x WHERE x.assembleia_id=a.id AND x.status='valida' AND (x.validade IS NULL OR x.validade>=current_date)
  AND (x.outorgado_usuario_id=p.outorgado_usuario_id OR (nullif(regexp_replace(p.outorgado_documento,'[^0-9A-Za-z]','','g'),'') IS NOT NULL AND regexp_replace(x.outorgado_documento,'[^0-9A-Za-z]','','g')=regexp_replace(p.outorgado_documento,'[^0-9A-Za-z]','','g')));
  IF a.limite_procuracoes>0 AND n>=a.limite_procuracoes THEN RAISE EXCEPTION 'Limite de procurações atingido para esta pessoa.'; END IF;
  IF p_presente AND a.status='convocada' THEN RAISE EXCEPTION 'Abra a sessão antes de confirmar presença.'; END IF;
  UPDATE cond_procuracoes SET status='valida',adimplente_confirmada=p_adimplente,liberacao_motivo=nullif(btrim(p_motivo),''),
   decidido_por=cond_assembleia_usuario(),decidido_em=now(),motivo=NULL WHERE id=p.id;
  IF p_presente THEN
   INSERT INTO cond_assembleia_presencas(assembleia_id,unidade_id,usuario_id,pessoa_nome,is_procurador,procuracao_id,procuracao_url,adimplente,liberado_motivo,origem)
   VALUES(a.id,p.outorgante_unidade_id,p.outorgado_usuario_id,p.outorgado_nome,true,p.id,p.anexo_url,p_adimplente,nullif(btrim(p_motivo),''),'presencial');
  END IF;
 ELSIF p_acao IN ('revogar','recusar') THEN
  IF p.status NOT IN ('pendente','valida') OR (p_acao='recusar' AND p.status<>'pendente') THEN RAISE EXCEPTION 'Esta procuração não aceita esta decisão.'; END IF;
  IF nullif(btrim(p_motivo),'') IS NULL THEN RAISE EXCEPTION 'Informe o motivo.'; END IF;
  UPDATE cond_procuracoes SET status=CASE WHEN p_acao='revogar' THEN 'revogada' ELSE 'recusada' END,
  motivo=left(p_motivo,1000),decidido_por=cond_assembleia_usuario(),decidido_em=now() WHERE id=p.id;
  -- Presença preservada para histórico; não autoriza voto após revogação.
 ELSE RAISE EXCEPTION 'Decisão inválida.'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.cond_assembleia_votar(p_pauta uuid, p_opcao uuid, p_unidade uuid, p_user_agent text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.cond_assembleia_pautas; a public.cond_assembleias; pr public.cond_assembleia_presencas;
        v_peso numeric; v_ip text; v_ant text; v_hash text; v_origem text; v_agora timestamptz; v_proc uuid; v_nome text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Não autenticado.'; END IF;
  p_user_agent:=left(p_user_agent,400);
  p := (SELECT t FROM public.cond_assembleia_pautas t WHERE id = p_pauta);
  IF p.id IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtext(p.assembleia_id::text)); END IF;
  p := (SELECT t FROM public.cond_assembleia_pautas t WHERE id=p_pauta);
  IF p.id IS NULL OR p.status <> 'em_votacao' THEN RAISE EXCEPTION 'Esta pauta não está em votação.'; END IF;
  a := (SELECT t FROM public.cond_assembleias t WHERE id = p.assembleia_id);
  IF a.status NOT IN ('em_andamento','sessao_permanente') THEN RAISE EXCEPTION 'A assembleia não está em sessão.'; END IF;
  IF a.status = 'sessao_permanente' AND a.sessao_ate IS NOT NULL AND a.sessao_ate < now() THEN RAISE EXCEPTION 'O prazo da sessão permanente terminou.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cond_assembleia_opcoes_voto WHERE id = p_opcao AND pauta_id = p_pauta) THEN RAISE EXCEPTION 'Opção inválida.'; END IF;
  IF public.cond_assembleia_eh_gestor(a.id) THEN v_origem := 'mesa';
  ELSIF p_unidade IN (SELECT public.cond_assembleia_unidades_do_usuario(a.id))
 THEN v_origem := 'app';
  ELSE RAISE EXCEPTION 'Você não representa esta unidade.'; END IF;
  pr := (SELECT t FROM public.cond_assembleia_presencas t WHERE assembleia_id = a.id AND unidade_id = p_unidade);
  IF pr.id IS NULL THEN RAISE EXCEPTION 'Faça o check-in da unidade antes de votar.'; END IF;
  IF pr.is_procurador AND ((pr.procuracao_id IS NULL AND NOT cond_assembleia_eh_gestor(a.id)) OR (pr.procuracao_id IS NOT NULL AND pr.procuracao_id IS DISTINCT FROM cond_procuracao_ativa(a.id,p_unidade))) THEN RAISE EXCEPTION 'Procuração revogada ou sem credenciamento. Regularize a presença na mesa.'; END IF;
  IF NOT EXISTS(SELECT 1 FROM cond_unidades un WHERE un.id=p_unidade AND un.condominio_id=a.condominio_id AND coalesce(un.status,true)) THEN RAISE EXCEPTION 'Unidade inválida.'; END IF;
  IF NOT pr.direito_voto THEN RAISE EXCEPTION 'Unidade sem direito a voto (inadimplente). Participa como ouvinte.'; END IF;
  IF EXISTS (SELECT 1 FROM public.cond_assembleia_votos WHERE pauta_id = p_pauta AND unidade_id = p_unidade) THEN RAISE EXCEPTION 'Esta unidade já votou nesta pauta.'; END IF;
  SELECT CASE WHEN a.criterio_peso = 'unidade' THEN 1 ELSE COALESCE(fracao_ideal, 0) END INTO v_peso FROM public.cond_unidades WHERE id = p_unidade;
  BEGIN v_ip := split_part(COALESCE(current_setting('request.headers', true)::json->>'x-forwarded-for', ''), ',', 1); EXCEPTION WHEN others THEN v_ip := NULL; END;
  v_agora := clock_timestamp();
  v_proc:=cond_procuracao_ativa(a.id,p_unidade);
  v_nome := CASE WHEN v_proc IS NOT NULL THEN (SELECT outorgado_nome FROM cond_procuracoes WHERE id=v_proc) ELSE (SELECT nome FROM usuarios WHERE id=cond_assembleia_usuario()) END;
  SELECT hash_auditoria INTO v_ant FROM public.cond_assembleia_votos WHERE assembleia_id = a.id ORDER BY created_at DESC, id DESC LIMIT 1;
  v_hash := encode(sha256(convert_to(concat_ws('|', COALESCE(v_ant, 'GENESIS'), a.id, p_pauta, p_unidade, p_opcao, v_peso, auth.uid(), v_ip, p_user_agent, to_char(v_agora AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')), 'UTF8')), 'hex');
  INSERT INTO public.cond_assembleia_votos (assembleia_id, pauta_id, unidade_id, opcao_id, peso_fracao, usuario_id, origem, ip, user_agent, hash_anterior, hash_auditoria, created_at, procuracao_id, representante_nome)
  VALUES (a.id, p_pauta, p_unidade, p_opcao, v_peso, auth.uid(), v_origem, NULLIF(v_ip, ''), left(p_user_agent, 400), v_ant, v_hash, v_agora,v_proc,v_nome);
  RETURN jsonb_build_object('hash', v_hash, 'em', v_agora);
END $$;

CREATE OR REPLACE FUNCTION public.cond_assembleia_votar_multiplo(p_pauta uuid, p_opcoes uuid[], p_unidade uuid, p_user_agent text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_multi boolean; v_max integer; v_n integer; v_abst integer; v_base jsonb; v_hash text; v_op uuid; i integer; v_agora timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext((SELECT assembleia_id::text FROM cond_assembleia_pautas WHERE id=p_pauta)));
  SELECT multipla_escolha, max_escolhas INTO v_multi, v_max FROM cond_assembleia_pautas WHERE id = p_pauta;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pauta não encontrada.'; END IF;
  v_n := coalesce(array_length(p_opcoes, 1), 0);
  IF v_n = 0 THEN RAISE EXCEPTION 'Selecione ao menos uma opção.'; END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(p_opcoes) x) <> v_n THEN RAISE EXCEPTION 'Opção repetida.'; END IF;
  IF (SELECT count(*) FROM cond_assembleia_opcoes_voto WHERE pauta_id = p_pauta AND id = ANY(p_opcoes)) <> v_n THEN RAISE EXCEPTION 'Opção inválida.'; END IF;
  SELECT count(*) INTO v_abst FROM cond_assembleia_opcoes_voto WHERE pauta_id = p_pauta AND id = ANY(p_opcoes) AND tipo = 'abstencao';
  IF v_abst > 0 AND v_n > 1 THEN RAISE EXCEPTION 'Abstenção não pode ser combinada com outras opções.'; END IF;
  IF NOT coalesce(v_multi, false) AND v_n > 1 THEN RAISE EXCEPTION 'Esta pauta aceita apenas uma opção.'; END IF;
  IF v_n > greatest(coalesce(v_max, 1), 1) THEN RAISE EXCEPTION 'Selecione no máximo % opções.', v_max; END IF;
  IF EXISTS (SELECT 1 FROM cond_assembleia_votos WHERE pauta_id = p_pauta AND unidade_id = p_unidade) THEN RAISE EXCEPTION 'Esta unidade já votou nesta pauta.'; END IF;

  PERFORM cond_assembleia_votar(p_pauta, p_opcoes[1], p_unidade, p_user_agent);
  SELECT to_jsonb(v) INTO v_base FROM cond_assembleia_votos v
   WHERE v.pauta_id = p_pauta AND v.unidade_id = p_unidade AND v.opcao_id = p_opcoes[1] LIMIT 1;
  v_hash := v_base->>'hash_auditoria';
  FOR i IN 2..v_n LOOP
    v_op := p_opcoes[i];
    v_agora := clock_timestamp();
    INSERT INTO cond_assembleia_votos(assembleia_id,pauta_id,unidade_id,opcao_id,peso_fracao,usuario_id,origem,ip,user_agent,hash_anterior,hash_auditoria,created_at,procuracao_id,representante_nome)
    SELECT v.assembleia_id,v.pauta_id,v.unidade_id,v_op,v.peso_fracao,v.usuario_id,v.origem,v.ip,v.user_agent,v_hash,
    encode(sha256(convert_to(concat_ws('|',v_hash,v.assembleia_id,v.pauta_id,v.unidade_id,v_op,v.peso_fracao,v.usuario_id,coalesce(v.ip,''),p_user_agent,to_char(v_agora AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US')),'UTF8')),'hex'),
    v_agora,v.procuracao_id,v.representante_nome FROM cond_assembleia_votos v
    WHERE v.pauta_id=p_pauta AND v.unidade_id=p_unidade AND v.opcao_id=p_opcoes[1]
    RETURNING hash_auditoria INTO v_hash;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.cond_assembleias_minhas(p_condominio uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(jsonb_agg(x ORDER BY x->>'data_hora' DESC NULLS LAST), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'id', a.id, 'titulo', a.titulo, 'tipo', a.tipo, 'formato', a.formato, 'data_hora', a.data_hora, 'data_hora_2a', a.data_hora_2a,
      'local', a.local, 'link_video', a.link_video, 'edital', a.edital, 'status', a.status, 'sessao_ate', a.sessao_ate,
      'unidades', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', un.id, 'numero', un.numero,
                     'delegada', cond_procuracao_ativa(a.id,un.id) IS NOT NULL AND NOT EXISTS(SELECT 1 FROM cond_procuracoes dp WHERE dp.id=cond_procuracao_ativa(a.id,un.id) AND dp.outorgado_usuario_id=cond_assembleia_usuario()), 'por_procuracao', cond_procuracao_ativa(a.id,un.id) IS NOT NULL, 'representante', pr.pessoa_nome, 'presente', pr.id IS NOT NULL, 'direito_voto', COALESCE(pr.direito_voto, false) AND un.id IN (SELECT cond_assembleia_unidades_do_usuario(a.id)))), '[]'::jsonb)
                     FROM public.cond_unidades un LEFT JOIN public.cond_assembleia_presencas pr ON pr.assembleia_id = a.id AND pr.unidade_id = un.id
                    WHERE un.condominio_id=a.condominio_id AND (un.id IN (SELECT public.cond_assembleia_unidades_do_usuario(a.id)) OR cond_assembleia_titular(un.id))),
      'pautas', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'ordem', p.ordem, 'titulo', p.titulo, 'descricao', p.descricao, 'quorum', p.quorum, 'status', p.status,
                    'opcoes', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', o.id, 'descricao', o.descricao, 'tipo', o.tipo) ORDER BY o.ordem), '[]'::jsonb) FROM public.cond_assembleia_opcoes_voto o WHERE o.pauta_id = p.id),
                    'meus_votos', (SELECT COALESCE(jsonb_agg(jsonb_build_object('unidade_id', v.unidade_id, 'opcao_id', v.opcao_id, 'hash', v.hash_auditoria)), '[]'::jsonb)
                                     FROM public.cond_assembleia_votos v WHERE v.pauta_id = p.id AND v.unidade_id IN (SELECT public.cond_assembleia_unidades_do_usuario(a.id)))
                  ) ORDER BY p.ordem), '[]'::jsonb) FROM public.cond_assembleia_pautas p WHERE p.assembleia_id = a.id)
    ) AS x
      FROM public.cond_assembleias a
     WHERE a.condominio_id = p_condominio
       AND a.status IN ('convocada','em_andamento','sessao_permanente','finalizada')
       AND (EXISTS (SELECT 1 FROM public.cond_assembleia_unidades_do_usuario(a.id)) OR EXISTS(SELECT 1 FROM cond_unidades u WHERE u.condominio_id=a.condominio_id AND cond_assembleia_titular(u.id)))
  ) t
$$;

CREATE OR REPLACE FUNCTION public.cond_assembleia_checkin(p_assembleia uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.cond_assembleias; n integer := 0; u uuid; proc cond_procuracoes; inseridos integer;
BEGIN
  a := (SELECT t FROM public.cond_assembleias t WHERE id = p_assembleia);
  IF a.id IS NULL OR a.status NOT IN ('em_andamento','sessao_permanente') THEN RAISE EXCEPTION 'O check-in abre quando a assembleia começar.'; END IF;
  IF a.formato = 'presencial' THEN RAISE EXCEPTION 'Assembleia presencial: o check-in é feito na recepção.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(a.id::text));
  a := (SELECT t FROM cond_assembleias t WHERE t.id=p_assembleia);
  IF a.status NOT IN ('em_andamento','sessao_permanente') THEN RAISE EXCEPTION 'A assembleia não está em sessão.'; END IF;
  IF a.sessao_ate IS NOT NULL AND a.status='sessao_permanente' AND a.sessao_ate<now() THEN RAISE EXCEPTION 'Sessão permanente encerrada.'; END IF;
  FOR u IN SELECT public.cond_assembleia_unidades_do_usuario(p_assembleia) LOOP
    proc := (SELECT t FROM cond_procuracoes t WHERE t.id=cond_procuracao_ativa(a.id,u));
    INSERT INTO public.cond_assembleia_presencas(assembleia_id,unidade_id,usuario_id,pessoa_nome,origem,registrado_por,is_procurador,procuracao_id,procuracao_url,adimplente,liberado_motivo)
    VALUES(a.id,u,cond_assembleia_usuario(),coalesce(proc.outorgado_nome,(SELECT nome FROM usuarios WHERE id=cond_assembleia_usuario())),
    'virtual',auth.uid(),proc.id IS NOT NULL,proc.id,proc.anexo_url,
    CASE WHEN proc.id IS NULL THEN true ELSE proc.adimplente_confirmada END,proc.liberacao_motivo)
    ON CONFLICT(assembleia_id,unidade_id) DO NOTHING;
    GET DIAGNOSTICS inseridos=ROW_COUNT; n:=n+inseridos;
  END LOOP;
  IF NOT EXISTS(SELECT 1 FROM cond_assembleia_unidades_do_usuario(a.id)) THEN RAISE EXCEPTION 'Somente proprietários ou procuradores cadastrados participam da assembleia.'; END IF;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.cond_assembleia_debate_enviar(p_pauta uuid, p_texto text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.cond_assembleia_pautas; a public.cond_assembleias; g boolean; u uuid; st text; n integer;
BEGIN
  IF p_texto IS NULL OR length(btrim(p_texto)) = 0 THEN RAISE EXCEPTION 'Escreva a mensagem.'; END IF;
  IF length(p_texto) > 4000 THEN RAISE EXCEPTION 'Mensagem muito longa (máx. 4000 caracteres).'; END IF;
  p := (SELECT t FROM public.cond_assembleia_pautas t WHERE id = p_pauta);
  IF p.id IS NULL THEN RAISE EXCEPTION 'Pauta não encontrada.'; END IF;
  a := (SELECT t FROM public.cond_assembleias t WHERE id = p.assembleia_id);
  IF NOT p.debate_ativo THEN RAISE EXCEPTION 'Esta pauta não tem debate.'; END IF;
  IF p.debate_encerrado OR p.status = 'encerrada' OR a.status IN ('rascunho','finalizada','cancelada') THEN RAISE EXCEPTION 'O debate desta pauta está fechado.'; END IF;
  g := public.cond_assembleia_eh_gestor(a.id);
  IF NOT g THEN
    SELECT x INTO u FROM public.cond_assembleia_unidades_do_usuario(a.id) x LIMIT 1;
    IF u IS NULL THEN RAISE EXCEPTION 'Somente proprietários ou procuradores participam do debate.'; END IF;
    SELECT count(*) INTO n FROM public.cond_assembleia_mensagens WHERE usuario_id = auth.uid() AND created_at > now() - interval '1 minute';
    IF n >= 5 THEN RAISE EXCEPTION 'Muitas mensagens seguidas. Aguarde um minuto.'; END IF;
  END IF;
  st := CASE WHEN g OR NOT p.debate_moderado THEN 'publicada' ELSE 'pendente' END;
  INSERT INTO public.cond_assembleia_mensagens (assembleia_id, pauta_id, unidade_id, usuario_id, autor_nome, texto, oficial, status)
  VALUES (a.id, p_pauta, u, auth.uid(),
          CASE WHEN g THEN 'Mesa diretora' ELSE (SELECT nome FROM public.usuarios WHERE id = cond_assembleia_usuario()) END,
          btrim(p_texto), g, st);
  RETURN st;
END $$;

CREATE OR REPLACE FUNCTION public.cond_assembleia_debate_listar(p_pauta uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.cond_assembleia_pautas; g boolean; pode_ler boolean;
BEGIN
  p := (SELECT t FROM public.cond_assembleia_pautas t WHERE id = p_pauta);
  IF p.id IS NULL THEN RAISE EXCEPTION 'Pauta não encontrada.'; END IF;
  g := public.cond_assembleia_eh_gestor(p.assembleia_id);
  pode_ler := g OR EXISTS (SELECT 1 FROM public.cond_assembleia_unidades_do_usuario(p.assembleia_id));
  IF NOT pode_ler THEN RAISE EXCEPTION 'Somente proprietários ou procuradores participam do debate.'; END IF;
  RETURN jsonb_build_object(
    'gestor', g,
    'ativo', p.debate_ativo, 'moderado', p.debate_moderado, 'encerrado', p.debate_encerrado OR p.status = 'encerrada',
    'mensagens', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id, 'autor', COALESCE(m.autor_nome, 'Condômino'),
        'unidade', (SELECT un.numero FROM public.cond_unidades un WHERE un.id = m.unidade_id),
        'texto', m.texto, 'oficial', m.oficial, 'fixada', m.fixada, 'status', m.status,
        'motivo', CASE WHEN g OR m.usuario_id = auth.uid() THEN m.motivo_rejeicao END,
        'minha', m.usuario_id = auth.uid(), 'em', m.created_at) ORDER BY m.fixada DESC, m.created_at)
      FROM public.cond_assembleia_mensagens m
      WHERE m.pauta_id = p_pauta AND (g OR m.status = 'publicada' OR m.usuario_id = auth.uid())), '[]'::jsonb));
END $$;

-- Toda presença pertence a uma unidade do condomínio da assembleia.
CREATE OR REPLACE FUNCTION public.cond_assembleia_presenca_escopo()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM cond_assembleias a JOIN cond_unidades u ON u.condominio_id=a.condominio_id
 WHERE a.id=NEW.assembleia_id AND u.id=NEW.unidade_id) THEN RAISE EXCEPTION 'Unidade fora do condomínio desta assembleia.'; END IF;
 IF NEW.procuracao_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM cond_procuracoes p WHERE p.id=NEW.procuracao_id AND p.assembleia_id=NEW.assembleia_id AND p.outorgante_unidade_id=NEW.unidade_id) THEN RAISE EXCEPTION 'Procuração incompatível com esta presença.'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION cond_assembleia_presenca_escopo() FROM PUBLIC,anon;
DROP TRIGGER IF EXISTS assembleia_presenca_escopo ON cond_assembleia_presencas;
CREATE TRIGGER assembleia_presenca_escopo BEFORE INSERT OR UPDATE ON cond_assembleia_presencas FOR EACH ROW EXECUTE FUNCTION cond_assembleia_presenca_escopo();
CREATE OR REPLACE FUNCTION public.cond_assembleia_preservar_votos()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE aid uuid; tem boolean;
BEGIN
 IF TG_TABLE_NAME='cond_assembleias' THEN aid:=OLD.id;
 ELSIF TG_TABLE_NAME='cond_assembleia_opcoes_voto' THEN SELECT assembleia_id INTO aid FROM cond_assembleia_pautas WHERE id=OLD.pauta_id;
 ELSE aid:=OLD.assembleia_id; END IF;
 PERFORM pg_advisory_xact_lock(hashtext(aid::text));
 IF TG_TABLE_NAME='cond_assembleias' THEN SELECT EXISTS(SELECT 1 FROM cond_assembleia_votos WHERE assembleia_id=aid) INTO tem;
 ELSIF TG_TABLE_NAME='cond_assembleia_pautas' THEN SELECT EXISTS(SELECT 1 FROM cond_assembleia_votos WHERE pauta_id=OLD.id) INTO tem;
 ELSIF TG_TABLE_NAME='cond_assembleia_presencas' THEN SELECT EXISTS(SELECT 1 FROM cond_assembleia_votos WHERE assembleia_id=aid AND unidade_id=OLD.unidade_id) INTO tem;
 ELSE SELECT EXISTS(SELECT 1 FROM cond_assembleia_votos WHERE pauta_id=OLD.pauta_id) INTO tem; END IF;
 IF tem AND (TG_OP='DELETE' OR (TG_TABLE_NAME='cond_assembleia_opcoes_voto' AND to_jsonb(NEW) IS DISTINCT FROM to_jsonb(OLD))
 OR (TG_TABLE_NAME='cond_assembleia_pautas' AND ((to_jsonb(NEW)->'quorum') IS DISTINCT FROM (to_jsonb(OLD)->'quorum') OR (to_jsonb(NEW)->'max_escolhas') IS DISTINCT FROM (to_jsonb(OLD)->'max_escolhas')))
 OR (TG_TABLE_NAME='cond_assembleias' AND ((to_jsonb(NEW)->'criterio_peso') IS DISTINCT FROM (to_jsonb(OLD)->'criterio_peso')))
 OR (TG_TABLE_NAME='cond_assembleia_presencas' AND ((to_jsonb(NEW)->'procuracao_id') IS DISTINCT FROM (to_jsonb(OLD)->'procuracao_id') OR (to_jsonb(NEW)->'is_procurador') IS DISTINCT FROM (to_jsonb(OLD)->'is_procurador'))))
 THEN RAISE EXCEPTION 'Operação bloqueada: preserve os votos e a representação já registrados.'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['cond_assembleias','cond_assembleia_pautas','cond_assembleia_opcoes_voto','cond_assembleia_presencas'] LOOP
 EXECUTE format('DROP TRIGGER IF EXISTS assembleia_preservar_votos ON public.%I',t);
 EXECUTE format('CREATE TRIGGER assembleia_preservar_votos BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION cond_assembleia_preservar_votos()',t);
END LOOP; END $$;
CREATE OR REPLACE FUNCTION public.cond_assembleia_finalizar(p_assembleia uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NOT cond_assembleia_eh_gestor(p_assembleia) THEN RAISE EXCEPTION 'Sem permissão.'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext(p_assembleia::text));
 IF NOT EXISTS(SELECT 1 FROM cond_assembleias WHERE id=p_assembleia AND status IN ('em_andamento','sessao_permanente')) THEN RAISE EXCEPTION 'Assembleia fora de sessão.'; END IF;
 UPDATE cond_assembleia_pautas SET status='encerrada',encerrada_em=now() WHERE assembleia_id=p_assembleia AND status='em_votacao';
 UPDATE cond_assembleias SET status='finalizada',finalizada_em=now(),updated_at=now() WHERE id=p_assembleia;
END $$;
CREATE OR REPLACE FUNCTION public.cond_assembleia_resultado(p_assembleia uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.cond_assembleias;
BEGIN
  a := (SELECT t FROM public.cond_assembleias t WHERE id = p_assembleia);
  IF a.id IS NULL THEN RETURN NULL; END IF;
  IF NOT public.cond_assembleia_eh_gestor(p_assembleia) AND NOT EXISTS (SELECT 1 FROM public.cond_assembleia_unidades_do_usuario(p_assembleia)) THEN
    RAISE EXCEPTION 'Sem acesso a esta assembleia.'; END IF;
  RETURN jsonb_build_object(
    'total_condominio', (SELECT CASE WHEN a.criterio_peso = 'unidade' THEN count(*)::numeric ELSE COALESCE(sum(fracao_ideal), 0) END FROM public.cond_unidades WHERE condominio_id = a.condominio_id AND COALESCE(status, true)),
    'unidades_total', (SELECT count(*) FROM public.cond_unidades WHERE condominio_id = a.condominio_id AND COALESCE(status, true)),
    'presentes', (SELECT count(*) FROM public.cond_assembleia_presencas WHERE assembleia_id = a.id),
    'presentes_peso', (SELECT COALESCE(sum(CASE WHEN a.criterio_peso = 'unidade' THEN 1 ELSE COALESCE(un.fracao_ideal, 0) END), 0) FROM public.cond_assembleia_presencas pr JOIN public.cond_unidades un ON un.id = pr.unidade_id WHERE pr.assembleia_id = a.id),
    'com_voto', (SELECT count(*) FROM public.cond_assembleia_presencas WHERE assembleia_id = a.id AND direito_voto),
    'pautas', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'ordem', p.ordem, 'titulo', p.titulo, 'quorum', p.quorum, 'status', p.status, 'multipla_escolha', p.multipla_escolha, 'max_escolhas', p.max_escolhas,
                 'opcoes', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', o.id, 'descricao', o.descricao, 'tipo', o.tipo,
                               'votos', (SELECT count(*) FROM public.cond_assembleia_votos v WHERE v.opcao_id = o.id),
                               'peso', (SELECT COALESCE(sum(peso_fracao), 0) FROM public.cond_assembleia_votos v WHERE v.opcao_id = o.id)) ORDER BY o.ordem), '[]'::jsonb)
                              FROM public.cond_assembleia_opcoes_voto o WHERE o.pauta_id = p.id)) ORDER BY p.ordem), '[]'::jsonb)
                 FROM public.cond_assembleia_pautas p WHERE p.assembleia_id = a.id)
  );
END $$;
REVOKE ALL ON FUNCTION cond_assembleia_resultado(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION cond_assembleia_resultado(uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.cond_assembleia_pautas_regras(p_assembleia uuid)
RETURNS TABLE(id uuid,multipla_escolha boolean,max_escolhas integer) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT p.id,p.multipla_escolha,p.max_escolhas FROM cond_assembleia_pautas p WHERE p.assembleia_id=p_assembleia
 AND (cond_assembleia_eh_gestor(p_assembleia) OR EXISTS(SELECT 1 FROM cond_assembleia_unidades_do_usuario(p_assembleia)));
$$;
REVOKE ALL ON FUNCTION cond_assembleia_pautas_regras(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION cond_assembleia_pautas_regras(uuid) TO authenticated;
-- Preferência restrita ao próprio cadastro; não altera demais campos de Meus Dados.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS idioma text;
CREATE OR REPLACE FUNCTION public.meu_idioma_salvar(p_idioma text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF p_idioma IS NULL OR p_idioma NOT IN ('pt-BR','en-US','es-ES') OR cond_assembleia_usuario() IS NULL THEN RAISE EXCEPTION 'Idioma ou usuário inválido.'; END IF;
 UPDATE usuarios SET idioma=p_idioma WHERE id=cond_assembleia_usuario();
END $$;
-- Consulta específica do contexto Master, sem leitura direta/fallback de empresas.
CREATE OR REPLACE FUNCTION public.fn_master_empresa_contexto(p_empresa uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.app_is_master(),false) THEN RAISE EXCEPTION 'Somente Master pode trocar contexto.'; END IF;
 RETURN (SELECT to_jsonb(e) FROM empresas e WHERE e.id=p_empresa);
END $$;
REVOKE ALL ON FUNCTION fn_master_empresa_contexto(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION fn_master_empresa_contexto(uuid) TO authenticated;
-- Bucket privado dedicado: upload por titular ou mesa; leitura só das partes/mesa.
INSERT INTO storage.buckets(id,name,public) VALUES('assembleias-procuracoes','assembleias-procuracoes',false) ON CONFLICT(id) DO NOTHING;
CREATE OR REPLACE FUNCTION public.cond_procuracao_arquivo(p_nome text,p_upload boolean DEFAULT false)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE a uuid; u uuid;
BEGIN
 IF auth.uid() IS NULL THEN RETURN false; END IF;
 BEGIN a:=split_part(p_nome,'/',1)::uuid; u:=split_part(p_nome,'/',2)::uuid; EXCEPTION WHEN invalid_text_representation THEN RETURN false; END;
 IF NOT EXISTS(SELECT 1 FROM cond_assembleias x JOIN cond_unidades un ON un.condominio_id=x.condominio_id WHERE x.id=a AND un.id=u) THEN RETURN false; END IF;
 IF cond_assembleia_eh_gestor(a) OR cond_assembleia_titular(u) THEN RETURN true; END IF;
 IF p_upload THEN RETURN false; END IF;
 RETURN EXISTS(SELECT 1 FROM cond_procuracoes p WHERE p.assembleia_id=a AND p.outorgante_unidade_id=u AND p.anexo_url=p_nome AND p.outorgado_usuario_id=cond_assembleia_usuario());
END $$;
DROP POLICY IF EXISTS assembleia_proc_arquivo_ler ON storage.objects;
CREATE POLICY assembleia_proc_arquivo_ler ON storage.objects FOR SELECT TO authenticated USING(bucket_id='assembleias-procuracoes' AND cond_procuracao_arquivo(name));
DROP POLICY IF EXISTS assembleia_proc_arquivo_enviar ON storage.objects;
CREATE POLICY assembleia_proc_arquivo_enviar ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='assembleias-procuracoes' AND cond_procuracao_arquivo(name,true));
DROP POLICY IF EXISTS assembleia_proc_arquivo_limpar ON storage.objects;
CREATE POLICY assembleia_proc_arquivo_limpar ON storage.objects FOR DELETE TO authenticated USING(bucket_id='assembleias-procuracoes' AND cond_procuracao_arquivo(name,true) AND NOT EXISTS(SELECT 1 FROM public.cond_procuracoes p WHERE p.anexo_url=name));

REVOKE ALL ON FUNCTION public.cond_assembleia_usuario() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_usuario() TO authenticated;

REVOKE ALL ON FUNCTION public.cond_assembleia_titular(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_titular(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.cond_assembleia_pode_gerir(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_pode_gerir(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.cond_assembleia_eh_gestor(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_eh_gestor(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.cond_procuracao_ativa(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_procuracao_ativa(uuid,uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.cond_assembleia_unidades_do_usuario(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_unidades_do_usuario(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.cond_procuracoes_apoio(uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_procuracoes_apoio(uuid,boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.cond_procuracoes_listar(uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_procuracoes_listar(uuid,boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.cond_procuracao_solicitar(uuid,uuid,uuid,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_procuracao_solicitar(uuid,uuid,uuid,text,text,text) TO authenticated;

REVOKE ALL ON FUNCTION public.cond_procuracao_decidir(uuid,text,text,boolean,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_procuracao_decidir(uuid,text,text,boolean,boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.cond_assembleia_votar(uuid,uuid,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_votar(uuid,uuid,uuid,text) TO authenticated;

REVOKE ALL ON FUNCTION public.cond_assembleia_votar_multiplo(uuid,uuid[],uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_votar_multiplo(uuid,uuid[],uuid,text) TO authenticated;

REVOKE ALL ON FUNCTION public.cond_assembleias_minhas(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_assembleias_minhas(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.cond_assembleia_checkin(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_checkin(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.cond_assembleia_debate_enviar(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_debate_enviar(uuid,text) TO authenticated;

REVOKE ALL ON FUNCTION public.cond_assembleia_debate_listar(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_debate_listar(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.cond_assembleia_preservar_votos() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_preservar_votos() TO authenticated;

REVOKE ALL ON FUNCTION public.cond_assembleia_finalizar(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_finalizar(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.meu_idioma_salvar(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.meu_idioma_salvar(text) TO authenticated;

REVOKE ALL ON FUNCTION public.cond_procuracao_arquivo(text,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_procuracao_arquivo(text,boolean) TO authenticated;

REVOKE ALL ON FUNCTION cond_assembleia_debate_moderar(uuid,text,text) FROM PUBLIC,anon;
COMMIT;
NOTIFY pgrst,'reload schema';
