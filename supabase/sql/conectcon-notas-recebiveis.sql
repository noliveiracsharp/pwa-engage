-- Executar inteiro no SQL Editor do banco próprio. Não altera valores, baixas ou boletos.
-- Requer módulo notas_fiscais e fin_rpc_empresa/cond_financeiro_permissao.
BEGIN;
ALTER TABLE public.notas_fiscais ADD COLUMN IF NOT EXISTS competencia date;
ALTER TABLE public.notas_fiscais ADD COLUMN IF NOT EXISTS chave_origem text;
ALTER TABLE public.notas_fiscais ADD COLUMN IF NOT EXISTS ambiente text;
CREATE UNIQUE INDEX IF NOT EXISTS notas_fiscais_origem_unica ON public.notas_fiscais(empresa_id,chave_origem) WHERE chave_origem IS NOT NULL AND status <> 'cancelada';
CREATE INDEX IF NOT EXISTS notas_fiscais_titulo_idx ON public.notas_fiscais(empresa_id,titulo_id);

-- Integra as NFS-e já emitidas pela régua, sem reenviar, apagar ou mudar títulos.
INSERT INTO public.notas_fiscais(empresa_id,tipo,status,parceiro_id,titulo_id,valor,itens,discriminacao,ref,numero,pdf_url,xml_url,erro,competencia,chave_origem)
SELECT t.empresa_id,'nfse',CASE WHEN t.nota_status IN ('processando','autorizada','erro','cancelada') THEN t.nota_status ELSE 'processando' END,t.parceiro_id,t.id,coalesce(t.nfse_valor,t.valor),
 jsonb_build_array(jsonb_build_object('descricao',t.descricao,'quantidade',1,'valor_unitario',coalesce(t.nfse_valor,t.valor),'total',coalesce(t.nfse_valor,t.valor))),t.descricao,t.nota_ref,t.nota_numero,t.nota_pdf_url,t.nota_xml_url,t.nota_erro,coalesce(t.data_competencia,t.vencimento),'titulo:'||t.id||':nfse'
FROM public.financeiro_titulos t WHERE t.tipo='receber' AND nullif(t.nota_ref,'') IS NOT NULL
AND NOT EXISTS(SELECT 1 FROM public.notas_fiscais n WHERE n.titulo_id=t.id AND n.tipo='nfse')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.fiscal_autorizar(p_empresa uuid, p_acao text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa);
BEGIN
 IF v IS NULL OR NOT public.cond_financeiro_permissao(p_acao,'/notas_fiscais') THEN RAISE EXCEPTION 'Sem permissão fiscal para esta empresa.'; END IF;
 RETURN v;
END $$;
REVOKE ALL ON FUNCTION public.fiscal_autorizar(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fiscal_autorizar(uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_fiscal_notas(p_empresa_id uuid, p_titulo_ids uuid[] DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid := public.fiscal_autorizar(p_empresa_id,'ler');
BEGIN
 RETURN QUERY SELECT jsonb_build_object('id',n.id,'empresa_id',n.empresa_id,'tipo',n.tipo,'status',n.status,'parceiro_id',n.parceiro_id,'orcamento_id',n.orcamento_id,'titulo_id',n.titulo_id,
 'valor',n.valor,'itens',n.itens,'numero',n.numero,'erro',n.erro,'created_at',n.created_at,'pdf_url',n.pdf_url,'xml_url',n.xml_url,'competencia',n.competencia,
 'cliente',coalesce(p.razao_social,p.nome_fantasia),'documento',p.documento,'oferta_numero',o.numero,'titulo_descricao',t.descricao)
 FROM public.notas_fiscais n LEFT JOIN public.parceiros p ON p.id=n.parceiro_id LEFT JOIN public.orcamentos o ON o.id=n.orcamento_id LEFT JOIN public.financeiro_titulos t ON t.id=n.titulo_id
 WHERE n.empresa_id=v AND (p_titulo_ids IS NULL OR n.titulo_id=ANY(p_titulo_ids)) ORDER BY n.created_at DESC LIMIT 1000;
END $$;

CREATE OR REPLACE FUNCTION public.fn_fiscal_origens(p_empresa_id uuid,p_origem text,p_busca text DEFAULT '',p_de date DEFAULT NULL,p_ate date DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid := public.fiscal_autorizar(p_empresa_id,'ler');
BEGIN
 IF p_origem='oferta' THEN
 RETURN QUERY SELECT jsonb_build_object('id',o.id,'descricao',concat(o.numero,' — ',coalesce(p.razao_social,p.nome_fantasia)))
 FROM public.orcamentos o LEFT JOIN public.parceiros p ON p.id=o.parceiro_id WHERE o.empresa_id=v AND concat(o.numero,' ',p.razao_social,' ',p.nome_fantasia,' ',p.documento) ILIKE '%'||p_busca||'%' ORDER BY p.razao_social,o.numero LIMIT 200;
 ELSE
 RETURN QUERY SELECT jsonb_build_object('id',t.id,'descricao',concat(t.descricao,' — ',coalesce(p.razao_social,p.nome_fantasia),' — ',to_char(t.vencimento,'DD/MM/YYYY'),' — R$ ',t.valor))
 FROM public.financeiro_titulos t LEFT JOIN public.parceiros p ON p.id=t.parceiro_id WHERE t.empresa_id=v AND t.tipo='receber' AND t.status IS DISTINCT FROM 'cancelado'
 AND (p_de IS NULL OR t.vencimento>=p_de) AND (p_ate IS NULL OR t.vencimento<=p_ate) AND concat(t.descricao,' ',p.razao_social,' ',p.nome_fantasia,' ',p.documento) ILIKE '%'||p_busca||'%' ORDER BY p.razao_social,t.vencimento LIMIT 200;
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fn_fiscal_contexto(p_empresa_id uuid,p_origem text,p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid := public.fiscal_autorizar(p_empresa_id,'ler'); src jsonb; linhas jsonb; cat jsonb; fc jsonb;
BEGIN
 IF p_origem='titulo' THEN
 SELECT jsonb_build_object('id',t.id,'tipo',t.tipo,'status',t.status,'empresa_id',t.empresa_id,'parceiro_id',t.parceiro_id,'valor',t.valor,'descricao',t.descricao,'data_competencia',t.data_competencia,'vencimento',t.vencimento,'origem_id',t.origem_id,'origem_tipo',t.origem_tipo) INTO src FROM public.financeiro_titulos t WHERE t.id=p_id AND t.empresa_id=v AND t.tipo='receber';
 SELECT coalesce(jsonb_agg(jsonb_build_object('item_id',ti.item_id,'descricao',ti.descricao,'quantidade',ti.quantidade,'valor',ti.valor,'natureza',oi.natureza)), '[]'::jsonb) INTO linhas
 FROM public.financeiro_titulos_itens ti LEFT JOIN public.orcamento_itens oi ON ti.origem_tipo='oferta_item' AND oi.id=ti.origem_id WHERE ti.titulo_id=p_id AND ti.empresa_id=v;
 ELSE
 SELECT jsonb_build_object('id',o.id,'parceiro_id',o.parceiro_id,'numero',o.numero,'empresa_id',o.empresa_id) INTO src FROM public.orcamentos o WHERE o.id=p_id AND o.empresa_id=v;
 SELECT coalesce(jsonb_agg(jsonb_build_object('item_id',i.item_id,'detalhe',i.detalhe,'quantidade',i.quantidade,'valor_unitario',i.valor_unitario,'natureza',i.natureza,'faturar_para_id',i.faturar_para_id)), '[]'::jsonb) INTO linhas FROM public.orcamento_itens i WHERE i.orcamento_id=p_id;
 END IF;
 IF src IS NULL THEN RAISE EXCEPTION 'Origem não encontrada nesta empresa.'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'descricao',i.descricao,'ncm',to_jsonb(i)->>'ncm','cfop_padrao',to_jsonb(i)->>'cfop_padrao','lc116',to_jsonb(i)->>'lc116','natureza',to_jsonb(i)->>'natureza')), '[]'::jsonb) INTO cat FROM public.itens i WHERE i.id IN (SELECT (e->>'item_id')::uuid FROM jsonb_array_elements(linhas) e WHERE nullif(e->>'item_id','') IS NOT NULL);
 SELECT r.fiscal_config INTO fc FROM public.cobranca_regua r WHERE r.empresa_id=v;
 RETURN jsonb_build_object('origem',src,'linhas',linhas,'catalogo',cat,'fiscal_config',coalesce(fc,'{}'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.fn_fiscal_rascunhos(p_empresa_id uuid,p_notas jsonb) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid:=public.fiscal_autorizar(p_empresa_id,'criar'); x jsonb; nid uuid; tid uuid; oid uuid; pid uuid; comp date; v_chave text; leg jsonb;
BEGIN
 IF jsonb_typeof(p_notas)<>'array' OR jsonb_array_length(p_notas) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Selecione entre 1 e 100 notas.'; END IF;
 FOR x IN SELECT value FROM jsonb_array_elements(p_notas) LOOP
 tid:=nullif(x->>'titulo_id','')::uuid; oid:=nullif(x->>'orcamento_id','')::uuid; pid:=nullif(x->>'parceiro_id','')::uuid; comp:=nullif(x->>'competencia','')::date;
 IF (tid IS NULL)=(oid IS NULL) THEN RAISE EXCEPTION 'Informe uma única origem.'; END IF;
 IF (SELECT round(sum((e->>'total')::numeric),2) FROM jsonb_array_elements(x->'itens') e) IS DISTINCT FROM round((x->>'valor')::numeric,2) THEN RAISE EXCEPTION 'Itens fiscais não fecham com o total.'; END IF;
 IF x->>'tipo' IS NULL OR x->>'tipo' NOT IN ('nfe','nfse') OR (x->>'valor')::numeric<=0 OR jsonb_array_length(x->'itens')=0 THEN RAISE EXCEPTION 'Nota inválida.'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.parceiros p WHERE p.id=pid AND p.empresa_id=v) THEN RAISE EXCEPTION 'Cliente de outra empresa ou ausente.'; END IF;
 IF tid IS NOT NULL THEN
 SELECT jsonb_build_object('parceiro_id',t.parceiro_id,'nota_ref',t.nota_ref,'nota_status',t.nota_status,'nota_numero',t.nota_numero,'nfse_numero',t.nfse_numero,'nfe_numero',t.nfe_numero) INTO leg FROM public.financeiro_titulos t WHERE t.id=tid AND t.empresa_id=v AND t.tipo='receber' AND t.status IS DISTINCT FROM 'cancelado' FOR UPDATE;
 IF leg IS NULL OR leg->>'parceiro_id' IS DISTINCT FROM pid::text THEN RAISE EXCEPTION 'Título ou tomador inválido.'; END IF;
 IF round((SELECT sum((e->>'valor')::numeric) FROM jsonb_array_elements(p_notas) e WHERE e->>'titulo_id'=tid::text),2) IS DISTINCT FROM (SELECT round(t.valor,2) FROM public.financeiro_titulos t WHERE t.id=tid) THEN RAISE EXCEPTION 'Total fiscal diferente do título.'; END IF;
 v_chave:='titulo:'||tid||':'||(x->>'tipo');
 IF EXISTS(SELECT 1 FROM public.financeiro_titulos t JOIN public.notas_fiscais n ON n.orcamento_id=t.origem_id AND n.parceiro_id=t.parceiro_id AND n.empresa_id=t.empresa_id WHERE t.id=tid AND t.origem_tipo='oferta' AND n.tipo=x->>'tipo' AND n.status<>'cancelada' AND ((n.competencia IS NULL AND t.categoria IS DISTINCT FROM 'Mensalidade de contrato') OR (n.competencia IS NOT NULL AND date_trunc('month',n.competencia)=date_trunc('month',coalesce(t.data_competencia,t.vencimento))))) THEN RAISE EXCEPTION 'Já existe nota pela Oferta para esta competência. Não emita pela parcela novamente.'; END IF;
 IF x->>'tipo'='nfse' AND nullif(leg->>'nota_ref','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.notas_fiscais n WHERE n.empresa_id=v AND n.titulo_id=tid AND n.tipo='nfse') THEN
 RAISE EXCEPTION 'Este título já tem nota na régua. Consulte a nota existente antes de emitir novamente.';
 END IF;
 IF nullif(leg->>CASE WHEN x->>'tipo'='nfe' THEN 'nfe_numero' ELSE 'nfse_numero' END,'') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.notas_fiscais n WHERE n.empresa_id=v AND n.titulo_id=tid AND n.tipo=x->>'tipo') THEN RAISE EXCEPTION 'Título com número fiscal já registrado. Vincule a nota existente.'; END IF;
 ELSE
 PERFORM 1 FROM public.orcamentos o WHERE o.id=oid AND o.empresa_id=v FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Oferta de outra empresa.'; END IF;
 IF x->>'recorrente'='true' AND comp IS NULL THEN RAISE EXCEPTION 'Informe a competência da mensalidade.'; END IF;
 v_chave:='oferta:'||oid||':'||pid||':'||(x->>'tipo')||':'||CASE WHEN x->>'recorrente'='true' THEN comp::text ELSE 'implantacao' END;
 -- Não faturar pela Oferta novamente se seus títulos já possuem rascunhos/envios.
 IF EXISTS(SELECT 1 FROM public.financeiro_titulos t WHERE t.empresa_id=v AND t.origem_tipo='oferta' AND t.origem_id=oid AND t.parceiro_id=pid AND (nullif(t.nota_ref,'') IS NOT NULL OR EXISTS(SELECT 1 FROM public.notas_fiscais n WHERE n.titulo_id=t.id AND n.tipo=x->>'tipo' AND n.status<>'cancelada')) AND ((x->>'recorrente' IS DISTINCT FROM 'true' AND t.categoria IS DISTINCT FROM 'Mensalidade de contrato') OR (x->>'recorrente'='true' AND t.categoria='Mensalidade de contrato' AND date_trunc('month',coalesce(t.data_competencia,t.vencimento))=date_trunc('month',comp)))) THEN RAISE EXCEPTION 'Já há faturamento pelos títulos desta Oferta. Use o Contas a Receber.'; END IF;
 END IF;
 SELECT n.id INTO nid FROM public.notas_fiscais n WHERE n.empresa_id=v AND n.status<>'cancelada' AND (n.chave_origem=v_chave OR (tid IS NOT NULL AND n.titulo_id=tid AND n.tipo=x->>'tipo') OR (n.chave_origem IS NULL AND oid IS NOT NULL AND n.orcamento_id=oid AND n.parceiro_id=pid AND n.tipo=x->>'tipo' AND (n.competencia IS NULL OR n.competencia=comp))) ORDER BY n.created_at DESC LIMIT 1;
 IF nid IS NOT NULL AND EXISTS(SELECT 1 FROM public.notas_fiscais n WHERE n.id=nid AND n.valor<>(x->>'valor')::numeric) THEN RAISE EXCEPTION 'Já existe nota com valor diferente. Revise a nota existente.'; END IF;
 IF nid IS NOT NULL THEN
 IF public.cond_financeiro_permissao('alterar','/notas_fiscais') THEN UPDATE public.notas_fiscais SET itens=x->'itens',discriminacao=x->>'discriminacao' WHERE id=nid AND status IN ('rascunho','erro'); END IF;
 RETURN NEXT jsonb_build_object('id',nid,'existente',true,'status',(SELECT status FROM public.notas_fiscais WHERE id=nid)); CONTINUE; END IF;
 INSERT INTO public.notas_fiscais(empresa_id,tipo,parceiro_id,orcamento_id,titulo_id,valor,itens,discriminacao,competencia,chave_origem)
 VALUES(v,x->>'tipo',pid,oid,tid,(x->>'valor')::numeric,x->'itens',x->>'discriminacao',comp,v_chave) RETURNING id INTO nid;
 RETURN NEXT jsonb_build_object('id',nid,'existente',false,'status','rascunho');
 END LOOP;
END $$;

-- Leitura e reserva usadas SOMENTE pelo motor fiscal externo após validar o usuário.
CREATE OR REPLACE FUNCTION public.fiscal_motor_contexto(p_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE n jsonb; v uuid; p uuid; emp jsonb; cli jsonb; reg jsonb; tok text;
BEGIN
 SELECT to_jsonb(nf) INTO n FROM public.notas_fiscais nf WHERE nf.id=p_id;
 v:=(n->>'empresa_id')::uuid; p:=(n->>'parceiro_id')::uuid;
 SELECT to_jsonb(e) INTO emp FROM public.empresas e WHERE e.id=v;
 SELECT to_jsonb(c) INTO cli FROM public.parceiros c WHERE c.id=p AND c.empresa_id=v;
 SELECT jsonb_build_object('fiscal_ambiente',r.fiscal_ambiente,'fiscal_config',r.fiscal_config,'nfe_config',r.nfe_config) INTO reg FROM public.cobranca_regua r WHERE r.empresa_id=v;
 SELECT s.fiscal_token INTO tok FROM public.cobranca_segredos s WHERE s.empresa_id=v;
 RETURN jsonb_build_object('nota',n,'empresa',emp,'cliente',cli,'regua',reg,'token',tok);
END $$;

CREATE OR REPLACE FUNCTION public.fiscal_motor_reservar(p_id uuid,p_ambiente text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE n record; r text; t record;
BEGIN
 SELECT nf.id,nf.status,nf.ambiente,nf.tipo,nf.titulo_id,nf.ref INTO n FROM public.notas_fiscais nf WHERE nf.id=p_id FOR UPDATE;
 IF n.id IS NULL OR n.status NOT IN ('rascunho','erro') THEN RAISE EXCEPTION 'Nota já enviada. Consulte o status.'; END IF;
 IF n.ambiente IS NOT NULL AND n.ambiente<>p_ambiente THEN RAISE EXCEPTION 'O ambiente da nota não pode mudar.'; END IF;
 IF n.titulo_id IS NOT NULL AND n.tipo='nfse' THEN
 SELECT ft.nota_ref,ft.nota_status INTO t FROM public.financeiro_titulos ft WHERE ft.id=n.titulo_id FOR UPDATE;
 r:=coalesce(n.ref,'t'||substr(replace(n.titulo_id::text,'-',''),1,20));
 IF t.nota_ref IS NOT NULL AND t.nota_ref<>r AND t.nota_status IS DISTINCT FROM 'cancelada' THEN RAISE EXCEPTION 'Título já possui outra nota fiscal.'; END IF;
 UPDATE public.notas_fiscais SET ref=r WHERE id=n.id;
 UPDATE public.financeiro_titulos SET nota_ref=r,nota_status='processando',nota_erro=NULL WHERE id=n.titulo_id;
 ELSE r:=coalesce(n.ref,'nf'||replace(n.id::text,'-','')); END IF;
 UPDATE public.notas_fiscais SET ref=r,status='processando',ambiente=p_ambiente,erro=NULL WHERE id=n.id;
 RETURN r;
END $$;

-- Referência estável em rascunhos de título, compartilhada com a régua.
CREATE OR REPLACE FUNCTION public.fiscal_ref_rascunho() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF NEW.titulo_id IS NOT NULL THEN NEW.ref:=coalesce(NEW.ref,CASE WHEN NEW.tipo='nfse' AND NOT EXISTS(SELECT 1 FROM public.notas_fiscais n WHERE n.titulo_id=NEW.titulo_id AND n.tipo='nfse') THEN 't'||substr(replace(NEW.titulo_id::text,'-',''),1,20) ELSE 'nf'||replace(NEW.id::text,'-','') END); END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS fiscal_ref_rascunho ON public.notas_fiscais;
CREATE TRIGGER fiscal_ref_rascunho BEFORE INSERT ON public.notas_fiscais FOR EACH ROW EXECUTE FUNCTION public.fiscal_ref_rascunho();

-- A régua consulta o mesmo rascunho; a reserva ocorre ANTES de chamar o provedor.
CREATE OR REPLACE FUNCTION public.fiscal_motor_automatico(p_titulo_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t record; nid uuid;
BEGIN
 SELECT ft.id,ft.empresa_id,ft.parceiro_id,ft.valor,ft.descricao,ft.data_competencia,ft.vencimento,ft.nfe_valor,ft.nota_ref INTO t FROM public.financeiro_titulos ft WHERE ft.id=p_titulo_id AND ft.tipo='receber' FOR UPDATE;
 IF t.id IS NULL THEN RAISE EXCEPTION 'Título inexistente.'; END IF;
 SELECT n.id INTO nid FROM public.notas_fiscais n WHERE n.titulo_id=t.id AND n.tipo='nfse' AND n.status<>'cancelada' ORDER BY n.created_at DESC LIMIT 1;
 IF nid IS NOT NULL THEN RETURN nid; END IF;
 IF coalesce(t.nfe_valor,0)>0 THEN RAISE EXCEPTION 'Título com produtos: gere a prévia fiscal manualmente para separar NF-e e NFS-e.'; END IF;
 IF t.nota_ref IS NOT NULL THEN RETURN NULL; END IF;
 INSERT INTO public.notas_fiscais(empresa_id,tipo,parceiro_id,titulo_id,valor,itens,discriminacao,chave_origem,competencia)
 VALUES(t.empresa_id,'nfse',t.parceiro_id,t.id,t.valor,jsonb_build_array(jsonb_build_object('item_id',NULL,'descricao',t.descricao,'quantidade',1,'valor_unitario',t.valor,'total',t.valor)),t.descricao,'titulo:'||t.id||':nfse',coalesce(t.data_competencia,t.vencimento)) RETURNING id INTO nid;
 RETURN nid;
END $$;
REVOKE ALL ON FUNCTION public.fiscal_motor_automatico(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fiscal_motor_automatico(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.fiscal_sincronizar_nota() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF pg_trigger_depth()>1 OR NEW.titulo_id IS NULL THEN RETURN NEW; END IF;
 IF NEW.tipo='nfse' THEN
 UPDATE public.financeiro_titulos SET nota_ref=NEW.ref,nota_status=NEW.status,nota_erro=NEW.erro,nota_numero=NEW.numero,nota_pdf_url=NEW.pdf_url,nota_xml_url=NEW.xml_url,
 nfse_numero=CASE WHEN NEW.status='autorizada' THEN NEW.numero ELSE nfse_numero END WHERE id=NEW.titulo_id AND empresa_id=NEW.empresa_id;
 ELSE
 UPDATE public.financeiro_titulos SET nfe_numero=CASE WHEN NEW.status='autorizada' THEN NEW.numero ELSE nfe_numero END,nfe_serie=CASE WHEN NEW.status='autorizada' THEN NEW.serie ELSE nfe_serie END WHERE id=NEW.titulo_id AND empresa_id=NEW.empresa_id;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS fiscal_sincronizar_nota ON public.notas_fiscais;
CREATE TRIGGER fiscal_sincronizar_nota AFTER UPDATE OF status,numero,pdf_url,xml_url,erro ON public.notas_fiscais FOR EACH ROW EXECUTE FUNCTION public.fiscal_sincronizar_nota();
CREATE OR REPLACE FUNCTION public.fiscal_sincronizar_titulo() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF pg_trigger_depth()>1 THEN RETURN NEW; END IF;
 UPDATE public.notas_fiscais SET status=CASE WHEN NEW.nota_status IN ('processando','autorizada','erro','cancelada') THEN NEW.nota_status ELSE status END,
 numero=NEW.nota_numero,pdf_url=NEW.nota_pdf_url,xml_url=NEW.nota_xml_url,erro=NEW.nota_erro WHERE titulo_id=NEW.id AND empresa_id=NEW.empresa_id AND tipo='nfse' AND ref=NEW.nota_ref AND status<>'cancelada';
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS fiscal_sincronizar_titulo ON public.financeiro_titulos;
CREATE TRIGGER fiscal_sincronizar_titulo AFTER UPDATE OF nota_status,nota_numero,nota_pdf_url,nota_xml_url,nota_erro ON public.financeiro_titulos FOR EACH ROW EXECUTE FUNCTION public.fiscal_sincronizar_titulo();

REVOKE ALL ON FUNCTION public.fn_fiscal_notas(uuid,uuid[]),public.fn_fiscal_origens(uuid,text,text,date,date),public.fn_fiscal_contexto(uuid,text,uuid),public.fn_fiscal_rascunhos(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_notas(uuid,uuid[]),public.fn_fiscal_origens(uuid,text,text,date,date),public.fn_fiscal_contexto(uuid,text,uuid),public.fn_fiscal_rascunhos(uuid,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.fiscal_motor_contexto(uuid),public.fiscal_motor_reservar(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fiscal_motor_contexto(uuid),public.fiscal_motor_reservar(uuid,text) TO service_role;
-- Leituras do motor legado por procedures; filtros existentes continuam no banco.
-- Exclusivas de service_role: nunca expõem tabelas de segredos ao navegador.
DO $motor$
DECLARE tab text; cols text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['auth_recuperacao_log','cadastro_contatos','cobranca_envios','cobranca_regua','cobranca_segredos','email_banners','empresas','empresas_email_canais','empresas_email_canais_segredos','empresas_email_config','empresas_email_segredos','empresas_instancias','financeiro_titulos','instancias','orcamentos','parceiros','reunioes','sdr_cadencia_config','sdr_leads','usuarios'] LOOP
 IF to_regclass('public.'||tab) IS NULL THEN CONTINUE; END IF;
 SELECT string_agg(format('r.%I',a.attname),', ' ORDER BY a.attnum) INTO cols FROM pg_attribute a WHERE a.attrelid=to_regclass('public.'||tab) AND a.attnum>0 AND NOT a.attisdropped;
 EXECUTE format('CREATE OR REPLACE FUNCTION public.%I() RETURNS SETOF public.%I LANGUAGE sql STABLE AS $q$ SELECT %s FROM public.%I r $q$', 'fn_motor_'||tab,tab,cols,tab);
 EXECUTE format('REVOKE ALL ON FUNCTION public.%I() FROM PUBLIC, anon, authenticated','fn_motor_'||tab);
 EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I() TO service_role','fn_motor_'||tab);
 END LOOP;
END $motor$;
COMMIT;
