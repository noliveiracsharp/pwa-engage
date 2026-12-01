-- Execute no banco próprio antes de atualizar cobranca-regua para v19.
-- Requer régua e procedures de autorização financeira existentes. Não agenda nem envia cobranças.
BEGIN;
ALTER TABLE public.cobranca_envios ADD COLUMN IF NOT EXISTS origem text NOT NULL DEFAULT 'automatico';
ALTER TABLE public.cobranca_envios ADD COLUMN IF NOT EXISTS pedido_id uuid;
ALTER TABLE public.cobranca_envios ADD COLUMN IF NOT EXISTS provider_id text;
ALTER TABLE public.cobranca_envios DROP CONSTRAINT IF EXISTS cobranca_envios_status_check;
ALTER TABLE public.cobranca_envios ADD CONSTRAINT cobranca_envios_status_check CHECK (status IN ('enviado','falhou','aberto','pendente','incerto'));
-- A unicidade automática permanece; envios manuais não bloqueiam lembretes da régua.
DO $$ DECLARE c record; BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='public.cobranca_envios'::regclass AND contype='u'
    AND pg_get_constraintdef(oid) = 'UNIQUE (titulo_id, etapa_dias, canal)'
  LOOP EXECUTE format('ALTER TABLE public.cobranca_envios DROP CONSTRAINT %I',c.conname); END LOOP;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS cobranca_envios_automatico_unico ON public.cobranca_envios(titulo_id,etapa_dias,canal) WHERE origem='automatico';
CREATE UNIQUE INDEX IF NOT EXISTS cobranca_envios_pedido_unico ON public.cobranca_envios(pedido_id) WHERE pedido_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS cobranca_envios_manual_recente ON public.cobranca_envios(titulo_id,canal,enviado_em DESC) WHERE origem='manual';

CREATE OR REPLACE FUNCTION public.cobranca_envio_manual_assumir(p_titulo_id uuid,p_canal text,p_pedido_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t jsonb; e jsonb; v_empresa uuid; v_destino text; p jsonb; BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Faça login novamente.'; END IF;
  IF p_canal NOT IN ('email','whatsapp') OR p_canal IS NULL OR p_pedido_id IS NULL THEN RAISE EXCEPTION 'Pedido inválido.'; END IF;
  SELECT to_jsonb(x) INTO t FROM public.financeiro_titulos x WHERE x.id=p_titulo_id;
  v_empresa := (t->>'empresa_id')::uuid;
  IF t IS NULL OR v_empresa IS NULL OR public.fin_rpc_empresa(v_empresa) IS DISTINCT FROM v_empresa OR
    NOT coalesce(public.cond_financeiro_permissao('alterar','/financeiro/receber'),false) THEN
    RAISE EXCEPTION 'Sem permissão para cobrar este título.';
  END IF;
  IF t->>'tipo' IS DISTINCT FROM 'receber' OR nullif(t->>'pago_em','') IS NOT NULL OR
    coalesce(t->>'status',t->>'situacao','') IN ('pago','cancelado','baixado') OR coalesce(t->>'cancelado','false')='true' THEN
    RAISE EXCEPTION 'Título pago ou cancelado não pode ser cobrado.';
  END IF;
  IF coalesce(nullif(t->>'linha_digitavel',''),nullif(t->>'pix_copia_cola',''),nullif(t->>'cobranca_id_externo','')) IS NULL THEN
    RAISE EXCEPTION 'Gere o boleto ou Pix antes de enviar.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_titulo_id::text || ':' || p_canal,0));
  SELECT to_jsonb(x) INTO e FROM public.cobranca_envios x WHERE x.pedido_id=p_pedido_id;
  IF e IS NOT NULL THEN
    IF e->>'titulo_id'<>p_titulo_id::text OR e->>'canal'<>p_canal THEN RAISE EXCEPTION 'Pedido inválido.'; END IF;
    RETURN jsonb_build_object('assumido',false,'envio',e);
  END IF;
  IF EXISTS(SELECT 1 FROM public.cobranca_envios x WHERE x.titulo_id=p_titulo_id AND x.canal=p_canal AND x.origem='manual'
    AND (x.status IN ('pendente','incerto') OR (x.status IN ('enviado','aberto') AND x.enviado_em>now()-interval '30 seconds'))) THEN
    RAISE EXCEPTION 'Já existe envio recente ou sem confirmação neste canal. Confira a auditoria antes de reenviar.';
  END IF;
  SELECT to_jsonb(x) INTO p FROM public.parceiros x WHERE x.id=(t->>'parceiro_id')::uuid;
  IF p_canal='email' THEN
    v_destino:=nullif(trim(p->>'email'),'');
    IF v_destino IS NULL OR v_destino !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN RAISE EXCEPTION 'Cliente sem e-mail válido.'; END IF;
  ELSE
    v_destino:=regexp_replace(coalesce(nullif(p->>'whatsapp',''),nullif(p->>'celular',''),nullif(p->>'telefone',''),p->>'telefone2',''),'\D','','g');
    IF length(v_destino) IN (10,11) THEN v_destino:='55'||v_destino; END IF;
    IF v_destino !~ '^[0-9]{8,15}$' THEN RAISE EXCEPTION 'Cliente sem telefone válido.'; END IF;
  END IF;
  INSERT INTO public.cobranca_envios(empresa_id,titulo_id,etapa_dias,canal,destino,status,origem,pedido_id)
    VALUES(v_empresa,p_titulo_id,0,p_canal,v_destino,'pendente','manual',p_pedido_id)
    RETURNING jsonb_build_object('id',id,'token',token,'status',status,'titulo_id',titulo_id,'canal',canal) INTO e;
  RETURN jsonb_build_object('assumido',true,'envio',e);
END $$;
REVOKE ALL ON FUNCTION public.cobranca_envio_manual_assumir(uuid,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cobranca_envio_manual_assumir(uuid,text,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.cobranca_envio_manual_contexto(p_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE e jsonb; t jsonb; p jsonb; emp jsonb; cfg jsonb; inst jsonb; BEGIN
  SELECT to_jsonb(x) INTO e FROM public.cobranca_envios x WHERE x.token=p_token AND x.origem='manual' AND x.status='pendente';
  IF e IS NULL THEN RAISE EXCEPTION 'Envio não disponível.'; END IF;
  SELECT to_jsonb(x) INTO t FROM public.financeiro_titulos x WHERE x.id=(e->>'titulo_id')::uuid AND x.empresa_id=(e->>'empresa_id')::uuid;
  SELECT to_jsonb(x) INTO p FROM public.parceiros x WHERE x.id=(t->>'parceiro_id')::uuid;
  SELECT to_jsonb(x) INTO emp FROM public.empresas x WHERE x.id=(e->>'empresa_id')::uuid;
  SELECT to_jsonb(x) INTO cfg FROM public.cobranca_regua x WHERE x.empresa_id=(e->>'empresa_id')::uuid;
  -- Instâncias atuais ficam em empresas_instancias (não na tabela legada instancias).
  SELECT to_jsonb(x) INTO inst FROM public.empresas_instancias x WHERE x.empresa_id=(e->>'empresa_id')::uuid
    AND coalesce(to_jsonb(x)->>'ativo','true')<>'false' AND coalesce(to_jsonb(x)->>'status','true')<>'false'
    AND coalesce(to_jsonb(x)->>'tipo','')<>'chat' AND nullif(to_jsonb(x)->>'instance_id','') IS NOT NULL
    AND nullif(to_jsonb(x)->>'token','') IS NOT NULL ORDER BY x.id LIMIT 1;
  IF t IS NULL OR emp IS NULL THEN RAISE EXCEPTION 'Cobrança indisponível.'; END IF;
  RETURN jsonb_build_object('envio',e,'titulo',t,'cliente',p,'empresa',emp,'regua',coalesce(cfg,jsonb_build_object('empresa_id',e->>'empresa_id')),'instancia',inst);
END $$;
REVOKE ALL ON FUNCTION public.cobranca_envio_manual_contexto(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cobranca_envio_manual_contexto(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.cobranca_envio_manual_finalizar(p_token uuid,p_status text,p_provider_id text DEFAULT NULL,p_erro text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_titulo uuid; BEGIN
  IF p_status NOT IN ('enviado','falhou','incerto') THEN RAISE EXCEPTION 'Estado inválido.'; END IF;
  UPDATE public.cobranca_envios SET status=CASE WHEN status='aberto' AND p_status='enviado' THEN 'aberto' ELSE p_status END,
    provider_id=p_provider_id,erro=left(p_erro,500),enviado_em=CASE WHEN p_status='enviado' THEN now() ELSE enviado_em END
    WHERE token=p_token AND origem='manual' AND status IN ('pendente','aberto') RETURNING titulo_id INTO v_titulo;
  IF v_titulo IS NULL THEN RAISE EXCEPTION 'Envio não disponível para confirmação.'; END IF;
  IF p_status='enviado' THEN UPDATE public.financeiro_titulos SET cobranca_enviada_em=now() WHERE id=v_titulo; END IF;
END $$;
REVOKE ALL ON FUNCTION public.cobranca_envio_manual_finalizar(uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cobranca_envio_manual_finalizar(uuid,text,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_cobranca_auditoria(p_empresa_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid:=public.fin_rpc_empresa(p_empresa_id); result jsonb; BEGIN
  IF v IS NULL OR NOT coalesce(public.cond_financeiro_permissao('ler','/financeiro/receber'),false) THEN RAISE EXCEPTION 'Empresa não autorizada.'; END IF;
  WITH env AS (SELECT e.id,e.titulo_id,e.etapa_dias,e.canal,e.destino,e.status,e.erro,e.enviado_em,e.aberto_em,e.aberturas,e.origem,
    t.descricao,t.valor FROM public.cobranca_envios e JOIN public.financeiro_titulos t ON t.id=e.titulo_id AND t.empresa_id=v
    WHERE e.empresa_id=v ORDER BY e.enviado_em DESC LIMIT 300)
  SELECT jsonb_build_object('envios',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.enviado_em DESC) FROM env e),'[]'::jsonb),
    'leituras',coalesce((SELECT jsonb_agg(jsonb_build_object('envio_id',l.envio_id,'documento',l.documento,'lido_em',l.lido_em) ORDER BY l.lido_em DESC)
      FROM public.cobranca_leituras l JOIN env e ON e.id=l.envio_id WHERE l.empresa_id=v),'[]'::jsonb)) INTO result;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.fn_cobranca_auditoria(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_cobranca_auditoria(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
