-- Gestão condominial: múltiplos síndicos, permissões por vínculo e contatos de manutenção.
-- Execute inteiro após os scripts de unidades, sindicatura, diretoria e Atendimentos.
-- Não recupera automaticamente cargos já retirados: confira e reindique os nomes necessários.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.cond_sindicatura') IS NULL OR to_regclass('public.cond_unidades_vinculos') IS NULL
 OR to_regprocedure('public.cond_atend_eh_gestor(uuid)') IS NULL THEN
 RAISE EXCEPTION 'Instale os scripts-base de unidades, sindicatura e Atendimentos antes deste script.'; END IF;
END $$;
CREATE INDEX IF NOT EXISTS cond_vinculos_diretoria_idx ON public.cond_unidades_vinculos(cond_unidade_id,funcao_condominio);
CREATE INDEX IF NOT EXISTS cond_sindicatura_usuario_unidade_idx ON public.cond_sindicatura(usuario_id,cond_unidade_id);
CREATE OR REPLACE FUNCTION public.cond_gestao_autoriza(p_condominio uuid,p_path text,p_acao text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT auth.uid() IS NOT NULL AND (
 coalesce(app_is_master(),false)
 OR EXISTS (SELECT 1 FROM cond_unidades_vinculos v JOIN cond_unidades un ON un.id=v.cond_unidade_id JOIN usuarios us ON us.id=v.usuario_id
 WHERE un.condominio_id=p_condominio AND (us.id=auth.uid() OR lower(us.email)=lower(auth.jwt()->>'email'))
 AND coalesce(un.status,true) AND coalesce(v.status,true) AND NOT coalesce(v.arquivado,false)
 AND coalesce(to_jsonb(v)->>'status_conexao','ativo')='ativo'
 AND (v.data_inicio IS NULL OR v.data_inicio<=current_date) AND (v.data_fim IS NULL OR v.data_fim>=current_date)
 AND (v.funcao_condominio IN ('sindico','subsindico') OR (coalesce((to_jsonb(v)->>'sindico_delegado')::boolean,false)
 AND (nullif(to_jsonb(v)->>'sindico_ate','') IS NULL OR (to_jsonb(v)->>'sindico_ate')::date>=current_date))))
 OR (p_condominio IN (SELECT cond_empresas_visiveis()) AND EXISTS (
 SELECT 1 FROM usuarios us JOIN perfil pr ON pr.id=us.perfil_id JOIN menu m ON m.perfil_id=us.perfil_id
 JOIN funcoes f ON f.id::text=coalesce(to_jsonb(m)->>'funcoes_id',to_jsonb(m)->>'funcao_id')
 WHERE (us.id=auth.uid() OR lower(us.email)=lower(auth.jwt()->>'email')) AND coalesce(us.status,true)
 AND lower(coalesce(pr.descricao,''))<>'morador' AND coalesce(to_jsonb(us)->>'tipo_acesso','backoffice')<>'morador'
 AND f.path=p_path AND coalesce((to_jsonb(m)->>'status')::boolean,true)
 AND coalesce((to_jsonb(m)->>('can_'||p_acao))::boolean,false))));
$$;
CREATE OR REPLACE FUNCTION public.cond_diretoria_listar(p_condominio uuid)
RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NOT (cond_gestao_autoriza(p_condominio,'/condominios/equipe','read') OR cond_gestao_autoriza(p_condominio,'/condominios/manutencoes','read')
 OR cond_gestao_autoriza(p_condominio,'/condominios/atendimentos','read') OR cond_gestao_autoriza(p_condominio,'/condominios/espacos','read')) THEN
 RAISE EXCEPTION 'Sem permissão para consultar a gestão deste condomínio.'; END IF;
 RETURN QUERY
 SELECT jsonb_build_object('id','u-'||v.id,'vinculo_id',v.id,'origem','unidade','usuario_id',v.usuario_id,
 'nome',us.nome,'email',us.email,'celular',us.celular,'funcao',v.funcao_condominio,'funcao_condominio',v.funcao_condominio,
 'cargo',CASE v.funcao_condominio WHEN 'sindico' THEN 'sindico_morador' WHEN 'gerente_predial' THEN 'gerente' ELSE v.funcao_condominio END,
 'cond_unidade_id',un.id,'unidade_label',concat_ws(' — ',b.nome,un.numero),'vinculo','morador',
 'inicio',v.data_inicio,'fim',v.data_fim,'status',coalesce(us.status,true) AND coalesce(un.status,true) AND coalesce(v.status,true)
 AND coalesce(to_jsonb(v)->>'status_conexao','ativo')='ativo'
 AND (v.data_inicio IS NULL OR v.data_inicio<=current_date) AND (v.data_fim IS NULL OR v.data_fim>=current_date))
 FROM cond_unidades_vinculos v JOIN cond_unidades un ON un.id=v.cond_unidade_id JOIN usuarios us ON us.id=v.usuario_id
 LEFT JOIN cond_blocos b ON b.id=un.cond_bloco_id
 WHERE un.condominio_id=p_condominio AND NOT coalesce(v.arquivado,false)
 AND v.funcao_condominio IN ('sindico','subsindico','gerente_predial','conselheiro_consultivo','conselheiro_fiscal')
 UNION ALL
 SELECT jsonb_build_object('id','s-'||si.id,'origem','sindicatura','usuario_id',si.usuario_id,'nome',si.sindico_nome,
 'email',coalesce(nullif(us.email,''),si.sindico_email),'celular',coalesce(nullif(us.celular,''),si.sindico_celular),
 'funcao','sindico','funcao_condominio','sindico','cargo',CASE si.modalidade WHEN 'profissional' THEN 'sindico_profissional' ELSE 'sindico_morador' END,
 'cond_unidade_id',si.cond_unidade_id,'unidade_label',concat_ws(' — ',b.nome,un.numero),'vinculo',si.modalidade,
 'inicio',si.inicio,'fim',si.fim,'status',(si.inicio IS NULL OR si.inicio<=current_date) AND (si.fim IS NULL OR si.fim>=current_date)
 AND coalesce(us.status,true))
 FROM cond_sindicatura si LEFT JOIN usuarios us ON us.id=si.usuario_id LEFT JOIN cond_unidades un ON un.id=si.cond_unidade_id
 LEFT JOIN cond_blocos b ON b.id=un.cond_bloco_id WHERE si.condominio_id=p_condominio
 UNION ALL
 SELECT jsonb_build_object('id','e-'||e.id,'equipe_id',e.id,'origem','equipe','usuario_id',to_jsonb(e)->>'usuario_id','nome',e.nome,
 'email',to_jsonb(e)->>'email','celular',e.celular,'cargo',e.cargo,'vinculo',e.vinculo,'inicio',e.inicio,'fim',e.fim,
 'cond_unidade_id',e.cond_unidade_id,'status',coalesce(e.status,true) AND (e.inicio IS NULL OR e.inicio<=current_date) AND (e.fim IS NULL OR e.fim>=current_date))
 FROM cond_equipe e WHERE e.condominio_id=p_condominio;
END $$;
CREATE OR REPLACE FUNCTION public.cond_sindicatura_salvar_mandato(p_condominio uuid,p_valores jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE pessoa uuid:=nullif(p_valores->>'usuario_id','')::uuid; unidade uuid:=nullif(p_valores->>'cond_unidade_id','')::uuid;
 modalidade text:=p_valores->>'modalidade'; registro uuid;
BEGIN
 IF NOT cond_gestao_autoriza(p_condominio,'/condominios/equipe','update') THEN RAISE EXCEPTION 'Sem permissão para alterar a sindicatura.'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_condominio::text,0));
 IF modalidade='morador' AND NOT EXISTS (SELECT 1 FROM cond_unidades_vinculos v JOIN cond_unidades un ON un.id=v.cond_unidade_id
 WHERE un.id=unidade AND un.condominio_id=p_condominio AND v.usuario_id=pessoa AND coalesce(un.status,true)
 AND coalesce(v.status,true) AND NOT coalesce(v.arquivado,false) AND v.papel IN ('proprietario','inquilino','preposto','familiar')
 AND (v.data_inicio IS NULL OR v.data_inicio<=current_date) AND (v.data_fim IS NULL OR v.data_fim>=current_date)
 AND coalesce(to_jsonb(v)->>'status_conexao','ativo')='ativo') THEN RAISE EXCEPTION 'Escolha um morador ativo deste condomínio.'; END IF;
 IF modalidade='profissional' AND NOT EXISTS (SELECT 1 FROM empresas e WHERE e.id=nullif(p_valores->>'empresa_id','')::uuid
 AND (coalesce(app_is_master(),false) OR e.id IN (SELECT cond_empresas_visiveis()) OR to_jsonb(e)->>'empresa_id'=app_usuario_empresa_id()::text)) THEN
 RAISE EXCEPTION 'Empresa de sindicatura não autorizada.'; END IF;
 IF coalesce(trim(p_valores->>'sindico_nome'),'')='' THEN RAISE EXCEPTION 'Informe o nome do síndico.'; END IF;
 INSERT INTO cond_sindicatura(condominio_id,modalidade,usuario_id,empresa_id,cond_unidade_id,sindico_nome,sindico_email,sindico_celular,inicio,fim,alerta_dias)
 VALUES(p_condominio,modalidade,CASE WHEN modalidade='morador' THEN pessoa END,nullif(p_valores->>'empresa_id','')::uuid,
 CASE WHEN modalidade='morador' THEN unidade END,trim(p_valores->>'sindico_nome'),nullif(p_valores->>'sindico_email',''),nullif(p_valores->>'sindico_celular',''),
 nullif(p_valores->>'inicio','')::date,nullif(p_valores->>'fim','')::date,nullif(p_valores->>'alerta_dias','')::integer)
 ON CONFLICT(condominio_id) DO UPDATE SET modalidade=excluded.modalidade,usuario_id=excluded.usuario_id,empresa_id=excluded.empresa_id,
 cond_unidade_id=excluded.cond_unidade_id,sindico_nome=excluded.sindico_nome,sindico_email=excluded.sindico_email,sindico_celular=excluded.sindico_celular,
 inicio=excluded.inicio,fim=excluded.fim,alerta_dias=excluded.alerta_dias,updated_at=now() RETURNING id INTO registro;
 -- Somente o escolhido recebe o cargo. Outros síndicos são preservados, inclusive o mandato anterior.
 IF modalidade='morador' THEN UPDATE cond_unidades_vinculos SET funcao_condominio='sindico'
 WHERE cond_unidade_id=unidade AND usuario_id=pessoa AND NOT coalesce(arquivado,false) AND coalesce(status,true); END IF;
 RETURN registro;
END $$;
CREATE OR REPLACE FUNCTION public.cond_vinculo_permissao_salvar(p_vinculo uuid,p_campo text,p_valor boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c uuid; resultado jsonb;
BEGIN
 SELECT un.condominio_id INTO c FROM cond_unidades_vinculos v JOIN cond_unidades un ON un.id=v.cond_unidade_id WHERE v.id=p_vinculo;
 IF c IS NULL OR NOT cond_gestao_autoriza(c,'/condominios/unidades','update') THEN RAISE EXCEPTION 'Sem permissão para alterar este vínculo.'; END IF;
 IF p_campo NOT IN ('is_residente','is_responsavel_financeiro','pode_reservar_espacos','pode_cadastrar_visitantes','pode_cadastrar_veiculos','pode_votar_assembleia','pode_ver_documentos','interfone_recebe')
 OR p_valor IS NULL THEN RAISE EXCEPTION 'Permissão inválida.'; END IF;
 EXECUTE format('UPDATE public.cond_unidades_vinculos SET %I=$1 WHERE id=$2 RETURNING to_jsonb(cond_unidades_vinculos)',p_campo) INTO resultado USING p_valor,p_vinculo;
 RETURN resultado;
END $$;
CREATE OR REPLACE FUNCTION public.cond_diretoria_indicar(p_unidade uuid,p_usuario uuid,p_funcao text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c uuid;
BEGIN
 SELECT condominio_id INTO c FROM cond_unidades WHERE id=p_unidade;
 IF c IS NULL OR NOT cond_gestao_autoriza(c,'/condominios/equipe','update') THEN RAISE EXCEPTION 'Sem permissão nesta unidade.'; END IF;
 IF p_funcao NOT IN ('sindico','subsindico','gerente_predial','conselheiro_consultivo','conselheiro_fiscal','condomino') THEN RAISE EXCEPTION 'Função inválida.'; END IF;
 IF EXISTS (SELECT 1 FROM cond_sindicatura WHERE condominio_id=c AND usuario_id=p_usuario AND cond_unidade_id=p_unidade) AND p_funcao<>'sindico' THEN
 RAISE EXCEPTION 'Altere primeiro o mandato de referência na Sindicatura.'; END IF;
 UPDATE cond_unidades_vinculos SET funcao_condominio=p_funcao WHERE cond_unidade_id=p_unidade AND usuario_id=p_usuario
 AND (data_inicio IS NULL OR data_inicio<=current_date) AND (data_fim IS NULL OR data_fim>=current_date)
 AND coalesce(to_jsonb(cond_unidades_vinculos)->>'status_conexao','ativo')='ativo' AND NOT coalesce(arquivado,false) AND coalesce(status,true) AND papel IN ('proprietario','inquilino','preposto','familiar');
 IF NOT FOUND THEN RAISE EXCEPTION 'Morador ativo não encontrado nesta unidade.'; END IF;
END $$;
-- Both the unit editor and the board respect the reference mandate.
CREATE OR REPLACE FUNCTION public.cond_sindicatura_proteger_referencia()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.funcao_condominio IS DISTINCT FROM OLD.funcao_condominio AND NEW.funcao_condominio IS DISTINCT FROM 'sindico'
 AND EXISTS (SELECT 1 FROM cond_sindicatura si WHERE si.usuario_id=OLD.usuario_id AND si.cond_unidade_id=OLD.cond_unidade_id) THEN
 RAISE EXCEPTION 'Altere primeiro o mandato de referência na Sindicatura.'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cond_sindicatura_referencia ON cond_unidades_vinculos;
CREATE TRIGGER cond_sindicatura_referencia BEFORE UPDATE OF funcao_condominio ON cond_unidades_vinculos
FOR EACH ROW EXECUTE FUNCTION cond_sindicatura_proteger_referencia();
REVOKE ALL ON FUNCTION public.cond_sindicatura_proteger_referencia() FROM public,anon,authenticated;
CREATE OR REPLACE FUNCTION public.cond_manutencao_concluir(p_os uuid,p_valores jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c uuid; resultado jsonb;
BEGIN
 SELECT condominio_id INTO c FROM manutencao_os WHERE id=p_os;
 IF c IS NULL OR NOT cond_gestao_autoriza(c,'/condominios/manutencoes','update') THEN RAISE EXCEPTION 'Sem permissão nesta manutenção.'; END IF;
 IF nullif(p_valores->>'ativo_id','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM manutencao_ativos WHERE id=(p_valores->>'ativo_id')::uuid AND condominio_id=c) THEN RAISE EXCEPTION 'Bem de outro condomínio.'; END IF;
 IF nullif(p_valores->>'modelo_id','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM manutencao_modelos WHERE id=(p_valores->>'modelo_id')::uuid AND condominio_id=c) THEN RAISE EXCEPTION 'Modelo de outro condomínio.'; END IF;
 UPDATE manutencao_os SET tipo=p_valores->>'tipo',prioridade=p_valores->>'prioridade',
 ativo_id=nullif(p_valores->>'ativo_id','')::uuid,modelo_id=nullif(p_valores->>'modelo_id','')::uuid,
 equipamento=p_valores->>'equipamento',local=p_valores->>'local',descricao=p_valores->>'descricao',
 observacoes=p_valores->>'observacoes',solicitante=p_valores->>'solicitante',checklist=p_valores->'checklist',
 data_prevista=(p_valores->>'data_prevista')::timestamptz,status='concluida',concluido_em=now()
 WHERE id=p_os AND condominio_id=c AND empresa_id=c AND status NOT IN ('concluida','cancelada') RETURNING to_jsonb(manutencao_os) INTO resultado;
 IF resultado IS NULL THEN RAISE EXCEPTION 'Esta manutenção já foi concluída ou cancelada. Atualize a lista.'; END IF;
 RETURN resultado;
END $$;
REVOKE ALL ON FUNCTION public.cond_gestao_autoriza(uuid,text,text),public.cond_diretoria_listar(uuid),public.cond_sindicatura_salvar_mandato(uuid,jsonb),public.cond_vinculo_permissao_salvar(uuid,text,boolean),public.cond_diretoria_indicar(uuid,uuid,text),public.cond_manutencao_concluir(uuid,jsonb) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.cond_gestao_autoriza(uuid,text,text),public.cond_diretoria_listar(uuid),public.cond_sindicatura_salvar_mandato(uuid,jsonb),public.cond_vinculo_permissao_salvar(uuid,text,boolean),public.cond_diretoria_indicar(uuid,uuid,text),public.cond_manutencao_concluir(uuid,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
