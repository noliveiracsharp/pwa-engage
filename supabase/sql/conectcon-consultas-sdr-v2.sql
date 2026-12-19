-- Consultas restantes + autorização do e-mail SDR. Execute inteiro ANTES de publicar o sistema e cobranca-regua v24.
-- Requer os scripts de Perfil gestor do Financeiro/SDR e Projetos já executados.
-- Uma transação: não altera registros, regras de envio automático ou permissões de tabela.
BEGIN;
-- Execute inteiro ANTES de publicar. Não altera registros, policies, grants de tabelas
-- nem procedures especializadas já instaladas. SECURITY INVOKER preserva a RLS
-- de empresa/perfil de cada tabela e evita que a procedure amplie o acesso.

DO $install$
DECLARE r record; cols text; fn text;
BEGIN
  FOR r IN
    SELECT c.oid, c.relname FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND (
      (c.relkind IN ('r','p') AND c.relrowsecurity)
      OR (c.relkind='v' AND c.relname IN ('parceiros','vw_menu_usuario_perfil'))
    )
  LOOP
    fn := 'fn_lista_' || r.relname;
    -- Mantém consultas existentes e suas regras de autorização/customizações.
    IF to_regprocedure(format('public.%I()',fn)) IS NOT NULL THEN CONTINUE; END IF;
    SELECT string_agg(format('t.%I', a.attname), ', ' ORDER BY a.attnum)
      INTO cols FROM pg_catalog.pg_attribute a
      WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped;
    IF cols IS NULL THEN CONTINUE; END IF;
    EXECUTE format('CREATE FUNCTION public.%I() RETURNS SETOF public.%I
      LANGUAGE sql STABLE SECURITY INVOKER AS $body$
      SELECT %s FROM public.%I t WHERE auth.uid() IS NOT NULL $body$',
      fn,r.relname,cols,r.relname);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I() FROM PUBLIC, anon',fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I() TO authenticated, service_role',fn);
  END LOOP;
END $install$;

DO $gallery$
BEGIN
 IF to_regclass('public.cond_albuns') IS NOT NULL
 AND to_regclass('public.cond_album_fotos') IS NOT NULL
 AND to_regclass('public.cond_foto_reacoes') IS NOT NULL
 AND to_regclass('public.cond_foto_comentarios') IS NOT NULL THEN
 IF to_regprocedure('public.fn_galeria_albuns_lista(uuid)') IS NULL THEN
 EXECUTE $ddl$
 CREATE FUNCTION public.fn_galeria_albuns_lista(p_condominio_id uuid)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER AS $body$
 SELECT coalesce(jsonb_agg(to_jsonb(a) || jsonb_build_object('cond_album_fotos',
   jsonb_build_array(jsonb_build_object('count', (SELECT count(f.id) FROM public.cond_album_fotos f WHERE f.album_id=a.id))))
   ORDER BY a.data_evento DESC NULLS LAST, a.id), '[]'::jsonb)
 FROM public.cond_albuns a WHERE a.condominio_id=p_condominio_id AND auth.uid() IS NOT NULL
 $body$ $ddl$;
 REVOKE ALL ON FUNCTION public.fn_galeria_albuns_lista(uuid) FROM PUBLIC, anon;
 GRANT EXECUTE ON FUNCTION public.fn_galeria_albuns_lista(uuid) TO authenticated, service_role;
 END IF;
 IF to_regprocedure('public.fn_galeria_fotos_lista(uuid)') IS NULL THEN
 EXECUTE $ddl$
 CREATE FUNCTION public.fn_galeria_fotos_lista(p_album_id uuid)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER AS $body$
 SELECT coalesce(jsonb_agg(to_jsonb(f) || jsonb_build_object(
 'cond_foto_reacoes', (SELECT coalesce(jsonb_agg(jsonb_build_object('tipo',r.tipo,'usuario_id',r.usuario_id)), '[]'::jsonb) FROM public.cond_foto_reacoes r WHERE r.foto_id=f.id),
 'cond_foto_comentarios', jsonb_build_array(jsonb_build_object('count', (SELECT count(c.id) FROM public.cond_foto_comentarios c WHERE c.foto_id=f.id))))
 ORDER BY f.ordem,f.created_at,f.id), '[]'::jsonb)
 FROM public.cond_album_fotos f WHERE f.album_id=p_album_id AND auth.uid() IS NOT NULL
 $body$ $ddl$;
 REVOKE ALL ON FUNCTION public.fn_galeria_fotos_lista(uuid) FROM PUBLIC, anon;
 GRANT EXECUTE ON FUNCTION public.fn_galeria_fotos_lista(uuid) TO authenticated, service_role;
 END IF;
 END IF;
END $gallery$;

-- Tabelas/views explicitamente usadas pelas leituras migradas. INVOKER conserva
-- os grants e policies já existentes; não concedemos acesso novo às tabelas.
DO $nominais$
DECLARE nome text; alvo regclass; cols text; fn text;
BEGIN
 FOREACH nome IN ARRAY ARRAY['chat_interno_canais','chat_interno_participantes','cond_assembleia_opcoes_voto','cond_assembleia_pautas','cond_assembleias','cond_atend_mensagens','cond_avisos','cond_avisos_envios','cond_documentos_categorias','cond_equipe','cond_espacos','cond_interfone_chamadas','cond_preferencias_catalogo','cond_profissoes','cond_unidades_vinculos','contratos_modelos','cotacao_aprovacoes','cotacoes','empresas','empresas_email_canais','estoque_movimentacoes','financeiro_categorias','financeiro_titulos','itens','kanban_etapas','manutencao_ativos','manutencao_modelos','manutencao_os','orcamento_interacoes','orcamento_itens','orcamentos','orcamentos_templates','parceiros','pedidos_compra','perfil','perfil_kanban','sdr_leads','sistema_versoes','usuario_kanban','usuarios','veiculos','whatsapp_verificacoes'] LOOP
  alvo:=to_regclass(format('public.%I',nome));
  IF alvo IS NULL THEN CONTINUE; END IF;
  fn:='fn_lista_'||nome;
  IF to_regprocedure(format('public.%I()',fn)) IS NOT NULL THEN CONTINUE; END IF;
  SELECT string_agg(format('t.%I',a.attname),', ' ORDER BY a.attnum) INTO cols
   FROM pg_catalog.pg_attribute a WHERE a.attrelid=alvo AND a.attnum>0 AND NOT a.attisdropped;
  EXECUTE format('CREATE FUNCTION public.%I() RETURNS SETOF public.%I LANGUAGE sql STABLE SECURITY INVOKER AS $body$ SELECT %s FROM public.%I t WHERE auth.uid() IS NOT NULL $body$',fn,nome,cols,nome);
  EXECUTE format('REVOKE ALL ON FUNCTION public.%I() FROM PUBLIC,anon',fn);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I() TO authenticated,service_role',fn);
 END LOOP;
END $nominais$;

NOTIFY pgrst, 'reload schema';


-- Execute após conectcon-consultas-sem-asterisco.sql. Não modifica dados nem amplia grants de tabelas.

DO $$ BEGIN
 IF to_regclass('public.sistema_versoes') IS NOT NULL AND to_regprocedure('public.fn_sistema_versao_atual()') IS NULL THEN
 EXECUTE $ddl$CREATE FUNCTION public.fn_sistema_versao_atual() RETURNS text
 LANGUAGE sql STABLE SECURITY INVOKER AS $body$
 SELECT v.versao FROM public.sistema_versoes v WHERE v.is_atual=true AND auth.uid() IS NOT NULL
 ORDER BY v.major DESC,v.minor DESC,v.patch DESC LIMIT 1 $body$ $ddl$;
 REVOKE ALL ON FUNCTION public.fn_sistema_versao_atual() FROM PUBLIC,anon;
 GRANT EXECUTE ON FUNCTION public.fn_sistema_versao_atual() TO authenticated;
 END IF;
END $$;
-- Informações institucionais da empresa do projeto: somente após validar o mesmo token público.
CREATE OR REPLACE FUNCTION public.compartilhado_empresa(p_token text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT jsonb_build_object('nome',to_jsonb(e)->>'nome','titulo',to_jsonb(e)->>'titulo',
 'nome_fantasia',to_jsonb(e)->>'nome_fantasia','razao_social',to_jsonb(e)->>'razao_social',
 'logo',to_jsonb(e)->>'logo','logo_url',to_jsonb(e)->>'logo_url','cnpj_cpf',to_jsonb(e)->>'cnpj_cpf')
 FROM public.projetos p JOIN public.empresas e ON e.id=p.empresa_id
 WHERE coalesce(p_token,'')<>'' AND p.token_compartilhamento::text=p_token LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.compartilhado_empresa(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.compartilhado_empresa(text) TO anon,authenticated;
NOTIFY pgrst,'reload schema';


-- Execute após conectcon-perfil-gestor-financeiro-sdr-v2.sql e antes de publicar cobranca-regua v24.
-- Só autoriza leitura: não envia mensagens, não altera leads nem agendas automáticas.

CREATE OR REPLACE FUNCTION public.sdr_email_contexto(p_lead uuid, p_empresa uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE resultado jsonb;
BEGIN
 IF auth.uid() IS NULL OR p_empresa IS NULL THEN RAISE EXCEPTION 'Sessão ou empresa inválida.' USING ERRCODE='42501'; END IF;
 IF NOT (public.app_is_master() OR p_empresa::text=public.app_usuario_empresa_id()::text) THEN
   RAISE EXCEPTION 'Empresa não autorizada.' USING ERRCODE='42501';
 END IF;
 SELECT to_jsonb(l) INTO resultado FROM public.sdr_leads l
 WHERE l.id=p_lead AND l.empresa_id=p_empresa
 AND (public.app_ve_tudo() OR l.responsavel_id=public.app_meu_usuario_id());
 RETURN resultado;
END $$;
REVOKE ALL ON FUNCTION public.sdr_email_contexto(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sdr_email_contexto(uuid,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';

COMMIT;
