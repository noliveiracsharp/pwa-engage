-- Planner e Agendas — Perfil de gestão, sem ampliar permissões de edição.
-- Execute inteiro depois dos scripts do Planner, Reuniões e Perfil gestor/Projetos.
-- Não altera compromissos, links públicos, convidados, tarefas nem agendas salvas.
BEGIN;
CREATE OR REPLACE FUNCTION public.planner_empresa(p_empresa_id uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := coalesce(p_empresa_id, public.app_usuario_empresa_id());
BEGIN
  IF auth.uid() IS NULL OR v IS NULL THEN RAISE EXCEPTION 'Sessão necessária.' USING ERRCODE='42501'; END IF;
  IF NOT public.app_is_master() AND v IS DISTINCT FROM public.app_usuario_empresa_id() THEN
    RAISE EXCEPTION 'Empresa não autorizada.' USING ERRCODE='42501';
  END IF;
  RETURN v;
END $$;
CREATE OR REPLACE FUNCTION public.fn_planner_escopo(p_empresa_id uuid)
RETURNS TABLE(usuario_id uuid, gestor boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.planner_empresa(p_empresa_id);
  RETURN QUERY SELECT public.app_meu_usuario_id(), public.app_ve_tudo();
END $$;

-- Protege inclusive consultas antigas, chamadas diretas e registros com ID conhecido.
-- Mantém as políticas de permissões existentes: estas restrições nunca dão acesso sozinhas.
DROP POLICY IF EXISTS planner_tarefas_escopo ON public.tarefas_usuarios;
CREATE POLICY planner_tarefas_escopo ON public.tarefas_usuarios AS RESTRICTIVE FOR SELECT TO authenticated
USING ((SELECT public.app_is_master()) OR (empresa_id = (SELECT public.app_usuario_empresa_id())
 AND ((SELECT public.app_ve_tudo()) OR criado_por = (SELECT public.app_meu_usuario_id()) OR responsavel_id = (SELECT public.app_meu_usuario_id()))));
DROP POLICY IF EXISTS planner_reunioes_escopo ON public.reunioes;
CREATE POLICY planner_reunioes_escopo ON public.reunioes AS RESTRICTIVE FOR SELECT TO authenticated
USING ((SELECT public.app_is_master()) OR (empresa_id = (SELECT public.app_usuario_empresa_id())
 AND ((SELECT public.app_ve_tudo()) OR criado_por = (SELECT public.app_meu_usuario_id()) OR participantes @> ARRAY[(SELECT public.app_meu_usuario_id())])));
DROP POLICY IF EXISTS planner_reunioes_editar ON public.reunioes;
CREATE POLICY planner_reunioes_editar ON public.reunioes AS RESTRICTIVE FOR UPDATE TO authenticated
USING (criado_por = (SELECT public.app_meu_usuario_id())) WITH CHECK (criado_por = (SELECT public.app_meu_usuario_id()));
DROP POLICY IF EXISTS planner_reunioes_excluir ON public.reunioes;
CREATE POLICY planner_reunioes_excluir ON public.reunioes AS RESTRICTIVE FOR DELETE TO authenticated
USING (criado_por = (SELECT public.app_meu_usuario_id()));
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['planner_expediente','planner_bloqueios'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS planner_agenda_escopo ON public.%I',t);
    EXECUTE format('CREATE POLICY planner_agenda_escopo ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated
      USING ((SELECT public.app_is_master()) OR (empresa_id = (SELECT public.app_usuario_empresa_id())
       AND ((SELECT public.app_ve_tudo()) OR usuario_id = (SELECT public.app_meu_usuario_id()))))',t);
  END LOOP;
END $$;
CREATE INDEX IF NOT EXISTS planner_tarefas_empresa_criador ON public.tarefas_usuarios(empresa_id,criado_por);
CREATE INDEX IF NOT EXISTS planner_reunioes_participantes ON public.reunioes USING gin(participantes);
CREATE INDEX IF NOT EXISTS planner_expediente_empresa ON public.planner_expediente(empresa_id);
CREATE INDEX IF NOT EXISTS planner_bloqueios_empresa_usuario ON public.planner_bloqueios(empresa_id,usuario_id,inicio);

CREATE OR REPLACE FUNCTION public.fn_planner_tarefas(p_empresa_id uuid, p_usuario_id uuid DEFAULT NULL, p_tarefa_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.planner_empresa(p_empresa_id); eu uuid := public.app_meu_usuario_id();
        alvo uuid := coalesce(p_usuario_id,eu); tudo boolean := public.app_ve_tudo(); resultado jsonb;
BEGIN
  IF NOT tudo AND alvo <> eu THEN RETURN '[]'::jsonb; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(s.r) ORDER BY (s.r).created_at DESC,(s.r).id),'[]'::jsonb) INTO resultado
  FROM (SELECT r FROM public.tarefas_usuarios r WHERE r.empresa_id=v
    AND (tudo OR r.criado_por=eu OR r.responsavel_id=eu)
    AND (p_tarefa_id IS NOT NULL OR r.criado_por=alvo OR r.responsavel_id=alvo)
    AND (p_tarefa_id IS NULL OR r.id=p_tarefa_id) ORDER BY r.created_at DESC,r.id LIMIT 1000) s;
  RETURN resultado;
END $$;

CREATE OR REPLACE FUNCTION public.fn_planner_tarefa(p_tarefa_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE resultado jsonb; eu uuid := public.app_meu_usuario_id();
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sessão necessária.' USING ERRCODE='42501'; END IF;
  SELECT to_jsonb(t) INTO resultado FROM public.tarefas_usuarios t WHERE t.id=p_tarefa_id
    AND (public.app_is_master() OR t.empresa_id=public.app_usuario_empresa_id())
    AND (public.app_ve_tudo() OR t.criado_por=eu OR t.responsavel_id=eu);
  RETURN resultado;
END $$;

CREATE OR REPLACE FUNCTION public.fn_planner_itens(p_empresa_id uuid,p_usuario_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.planner_empresa(p_empresa_id); eu uuid := public.app_meu_usuario_id();
 tudo boolean := public.app_ve_tudo(); projetos jsonb; nomes jsonb;
BEGIN
  IF p_usuario_id IS NULL OR (NOT tudo AND p_usuario_id<>eu) THEN
    RETURN jsonb_build_object('tarefas','[]'::jsonb,'projetos','[]'::jsonb,'nomes','[]'::jsonb);
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(s.r)),'[]'::jsonb) INTO projetos FROM (
    SELECT t AS r FROM public.projetos_tarefas t WHERE t.empresa_id=v
    AND (to_jsonb(t)->>'responsavel_id'=p_usuario_id::text OR to_jsonb(t)->>'usuario_id'=p_usuario_id::text
      OR t.responsaveis @> ARRAY[p_usuario_id] OR t.criado_por=p_usuario_id)
    AND (tudo OR t.id IN (SELECT public.app_tarefas_visiveis())) ORDER BY t.id LIMIT 1000) s;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'nome',p.nome)),'[]'::jsonb) INTO nomes
    FROM public.projetos p WHERE p.empresa_id=v AND p.id IN (
      SELECT (x->>'projeto_id')::uuid FROM jsonb_array_elements(projetos) x WHERE x->>'projeto_id' IS NOT NULL);
  RETURN jsonb_build_object('tarefas',public.fn_planner_tarefas(v,p_usuario_id),'projetos',projetos,'nomes',nomes);
END $$;

CREATE OR REPLACE FUNCTION public.fn_planner_agenda(p_empresa_id uuid,p_usuarios uuid[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.planner_empresa(p_empresa_id); eu uuid := public.app_meu_usuario_id(); tudo boolean := public.app_ve_tudo();
 ids uuid[]; expedientes jsonb; bloqueios jsonb; reunioes jsonb;
BEGIN
  IF coalesce(cardinality(p_usuarios),0)>50 THEN RAISE EXCEPTION 'Selecione até 50 agendas.'; END IF;
  SELECT coalesce(array_agg(u.id),'{}'::uuid[]) INTO ids FROM public.usuarios u WHERE u.empresa_id=v
    AND u.id=ANY(coalesce(p_usuarios,ARRAY[eu])) AND (tudo OR u.id=eu);
  SELECT coalesce(jsonb_agg(to_jsonb(e)),'[]'::jsonb) INTO expedientes FROM public.planner_expediente e WHERE e.empresa_id=v AND e.usuario_id=ANY(ids);
  SELECT coalesce(jsonb_agg(to_jsonb(s.b)),'[]'::jsonb) INTO bloqueios FROM (
    SELECT b FROM public.planner_bloqueios b WHERE b.empresa_id=v AND b.usuario_id=ANY(ids) ORDER BY b.inicio,b.id LIMIT 2000) s;
  SELECT coalesce(jsonb_agg(to_jsonb(s.r)),'[]'::jsonb) INTO reunioes FROM (
    SELECT r FROM public.reunioes r WHERE r.empresa_id=v AND r.inicio>=current_timestamp-interval '400 days'
      AND (tudo OR r.criado_por=eu OR r.participantes @> ARRAY[eu])
      AND (p_usuarios IS NULL OR r.criado_por=ANY(ids) OR r.participantes && ids)
      ORDER BY r.inicio,r.id LIMIT 2000) s;
  RETURN jsonb_build_object('expedientes',expedientes,'bloqueios',bloqueios,'reunioes',reunioes);
END $$;
REVOKE ALL ON FUNCTION public.planner_empresa(uuid), public.fn_planner_escopo(uuid), public.fn_planner_tarefas(uuid,uuid,uuid),
 public.fn_planner_tarefa(uuid), public.fn_planner_itens(uuid,uuid), public.fn_planner_agenda(uuid,uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.planner_empresa(uuid), public.fn_planner_escopo(uuid), public.fn_planner_tarefas(uuid,uuid,uuid),
 public.fn_planner_tarefa(uuid), public.fn_planner_itens(uuid,uuid), public.fn_planner_agenda(uuid,uuid[]) TO authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
