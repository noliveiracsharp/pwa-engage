-- Rescisão por contratação: complementar aos scripts de rescisão já executados.
-- Execute inteiro no banco próprio. Reaplicável; não cancela nem apaga títulos existentes.
BEGIN;
CREATE TABLE IF NOT EXISTS public.clientes_contratos_ofertas (
 empresa_id uuid NOT NULL, cliente_id uuid NOT NULL, oferta_id uuid NOT NULL,
 numero text, inicio date, vigencia_meses int, prazo_indeterminado boolean NOT NULL DEFAULT false,
 taxa_ativacao numeric(14,2) NOT NULL DEFAULT 0, aviso_dias int NOT NULL DEFAULT 30,
 mensalidade numeric(14,2) NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
 PRIMARY KEY (empresa_id, cliente_id, oferta_id)
);
GRANT ALL ON public.clientes_contratos_ofertas TO service_role;
REVOKE ALL ON public.clientes_contratos_ofertas FROM anon, authenticated;
ALTER TABLE public.clientes_contratos_ofertas ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS clientes_contratos_ofertas_oferta_idx ON public.clientes_contratos_ofertas(oferta_id);
ALTER TABLE public.contratos_rescisoes ADD COLUMN IF NOT EXISTS oferta_id uuid;
CREATE INDEX IF NOT EXISTS contratos_rescisoes_oferta_idx ON public.contratos_rescisoes(empresa_id, cliente_id, oferta_id);

-- Um título só é recorrente quando sua natureza financeira é conhecida. Nunca inferir pela data/parcela.
CREATE OR REPLACE FUNCTION public.rescisao_titulo_mensal(p_categoria text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$ SELECT lower(btrim(coalesce(p_categoria,''))) IN ('mensalidade de contrato','mensalidade','serviço recorrente','servico recorrente','serviços recorrentes','servicos recorrentes') $$;

-- Helper privado: Ofertas ganhas/ativadas ou já faturadas, incluindo vendas e contratos mistos.
CREATE OR REPLACE FUNCTION public.fn_rescisao_contratacoes(v uuid, p_cliente uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT coalesce(jsonb_agg(q.d ORDER BY q.numero), '[]'::jsonb) FROM (
 SELECT o.numero, jsonb_build_object(
  'oferta_id',o.id,'numero',o.numero,'inicio',coalesce(c.inicio::text,lc.inicio::text,nullif(to_jsonb(o)->>'dt_primeiro_faturamento',''),left(o.created_at::text,10)),
  'vigencia_meses',coalesce(c.vigencia_meses,lc.vigencia_meses,nullif(to_jsonb(o)->>'vigencia_meses','')::numeric::int),
  'prazo_indeterminado',coalesce(c.prazo_indeterminado,(to_jsonb(o)->>'prazo_indeterminado')::boolean,false),
  'taxa_ativacao',coalesce(c.taxa_ativacao,lc.taxa_ativacao,nullif(to_jsonb(o)->>'taxa_instalacao','')::numeric,0),
  'aviso_dias',coalesce(c.aviso_dias,lc.aviso_dias,30),'mensalidade',coalesce(c.mensalidade,lc.mensalidade,nullif(to_jsonb(o)->>'total_recorrente','')::numeric,0),
  'total_pontual',coalesce(nullif(to_jsonb(o)->>'total_liquido','')::numeric,0),
  'apto',coalesce(nullif(to_jsonb(o)->>'total_recorrente','')::numeric,0)>0,
  'salvo',c.oferta_id IS NOT NULL OR lc.id IS NOT NULL,'sugerido_oferta',c.oferta_id IS NULL AND lc.id IS NULL,
  'situacao',o.situacao,
  'em_analise',exists(SELECT 1 FROM contratos_rescisoes r WHERE r.empresa_id=v AND r.cliente_id=p_cliente AND r.oferta_id=o.id AND r.status IN ('respondido','em_retencao')),
  'rescindido',exists(SELECT 1 FROM contratos_rescisoes r WHERE r.empresa_id=v AND r.cliente_id=p_cliente AND r.oferta_id=o.id AND r.status='efetivado'),
  'saldo_pontual',coalesce((SELECT sum(greatest(t.valor-coalesce(nullif(to_jsonb(t)->>'valor_pago','')::numeric,0),0)) FROM financeiro_titulos t
    WHERE t.empresa_id=v AND t.parceiro_id=p_cliente AND t.tipo='receber' AND t.origem_tipo='oferta' AND t.origem_id=o.id
    AND t.status NOT IN ('cancelado','pago') AND NOT rescisao_titulo_mensal(t.categoria)),0),
  'parcelas_quitadas', (SELECT count(*) FROM financeiro_titulos t WHERE t.empresa_id=v AND t.parceiro_id=p_cliente AND t.tipo='receber' AND t.origem_tipo='oferta' AND t.origem_id=o.id AND t.status='pago' AND NOT rescisao_titulo_mensal(t.categoria)),
  'parcelas_pontuais', (SELECT count(*) FROM financeiro_titulos t WHERE t.empresa_id=v AND t.parceiro_id=p_cliente AND t.tipo='receber' AND t.origem_tipo='oferta' AND t.origem_id=o.id AND t.status<>'cancelado' AND NOT rescisao_titulo_mensal(t.categoria))
 ) AS d FROM orcamentos o
 LEFT JOIN clientes_contratos_ofertas c ON c.empresa_id=v AND c.cliente_id=p_cliente AND c.oferta_id=o.id
 LEFT JOIN clientes_contratos lc ON lc.empresa_id=v AND lc.cliente_id=p_cliente AND ltrim(lc.numero,'#')=ltrim(o.numero,'#') AND coalesce(nullif(to_jsonb(o)->>'total_recorrente','')::numeric,0)>0
 WHERE o.empresa_id=v AND o.parceiro_id=p_cliente AND (
   exists(SELECT 1 FROM kanban_etapas k WHERE k.id=o.kanban_etapa_id AND coalesce(to_jsonb(k)->>'etapa_ganha','false')='true')
   OR lower(o.situacao) IN ('ativação','ativacao','aprovado','ganho')
   OR exists(SELECT 1 FROM financeiro_titulos t WHERE t.empresa_id=v AND t.parceiro_id=p_cliente AND t.tipo='receber' AND t.origem_tipo='oferta' AND t.origem_id=o.id)
 )
 UNION ALL
 SELECT c.numero, jsonb_build_object('oferta_id',null,'numero',coalesce(c.numero,'Contrato anterior ao sistema'),'inicio',c.inicio,
  'vigencia_meses',c.vigencia_meses,'taxa_ativacao',c.taxa_ativacao,'aviso_dias',c.aviso_dias,'mensalidade',c.mensalidade,'salvo',true,
  'apto',true,'em_analise',exists(SELECT 1 FROM contratos_rescisoes r WHERE r.empresa_id=v AND r.cliente_id=p_cliente AND r.oferta_id IS NULL AND r.status IN ('respondido','em_retencao')),'total_pontual',0,'saldo_pontual',0,'rescindido',exists(SELECT 1 FROM contratos_rescisoes r WHERE r.empresa_id=v AND r.cliente_id=p_cliente AND r.oferta_id IS NULL AND r.status='efetivado'))
 FROM clientes_contratos c WHERE c.empresa_id=v AND c.cliente_id=p_cliente AND c.mensalidade>0
 AND NOT exists(SELECT 1 FROM orcamentos o WHERE o.empresa_id=v AND o.parceiro_id=p_cliente AND ltrim(o.numero,'#')=ltrim(c.numero,'#'))
 ) q;
$$;

CREATE OR REPLACE FUNCTION public.fn_rescisao_contrato(v uuid,p_cliente uuid,p_oferta uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT x FROM jsonb_array_elements(fn_rescisao_contratacoes(v,p_cliente)) x
 WHERE nullif(x->>'oferta_id','')::uuid IS NOT DISTINCT FROM p_oferta AND (x->>'apto')::boolean LIMIT 1;
$$;

-- Compatibilidade: não sugerir uma venda como contrato mensal nem escolher entre múltiplos contratos.
CREATE OR REPLACE FUNCTION public.fn_contrato_cliente_base(v uuid,p_cliente uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT CASE WHEN count(*)=1 THEN jsonb_agg(x)->0 ELSE jsonb_build_object('salvo',false,'apto',false,'aviso_dias',30,'mensalidade',0) END
 FROM jsonb_array_elements(fn_rescisao_contratacoes(v,p_cliente)) x WHERE (x->>'apto')::boolean AND NOT (x->>'rescindido')::boolean;
$$;
CREATE OR REPLACE FUNCTION public.fn_contrato_cliente_ver(p_cliente_id uuid, p_empresa_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id);
BEGIN
  IF v IS NULL OR p_cliente_id IS NULL OR NOT public.fn_cliente_da_empresa(v,p_cliente_id) THEN RAISE EXCEPTION 'Sem permissão para este cliente.'; END IF;
  RETURN jsonb_build_object(
    'contrato', public.fn_contrato_cliente_base(v, p_cliente_id),
    'contratacoes',public.fn_rescisao_contratacoes(v,p_cliente_id),
    'titulos', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'descricao', t.descricao, 'categoria', t.categoria,
        'vencimento', t.vencimento, 'valor', t.valor, 'status', t.status,'origem_tipo',t.origem_tipo,'origem_id',t.origem_id,'valor_pago',coalesce(nullif(to_jsonb(t)->>'valor_pago','')::numeric,0)) ORDER BY t.vencimento)
      FROM public.financeiro_titulos t
     WHERE t.empresa_id = v AND t.parceiro_id = p_cliente_id AND t.tipo = 'receber'
       AND t.status <> 'cancelado'), '[]'::jsonb),
    'rescisoes', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'oferta_id',r.oferta_id, 'token', r.token, 'status', r.status, 'canal', r.canal,
        'data_solicitacao', r.data_solicitacao, 'respondente_nome', r.respondente_nome, 'respondente_cargo', r.respondente_cargo,
        'contato', r.contato, 'motivo', r.motivo, 'motivo_outro', r.motivo_outro, 'classificacao', r.classificacao,
        'origem_causa', r.origem_causa, 'areas_falha', r.areas_falha, 'pilares', r.pilares, 'decisao', r.decisao,
        'sugestao', r.sugestao, 'nps', r.nps, 'validar_gestor', r.validar_gestor, 'aceite_custos', r.aceite_custos,
        'aceite_em', r.aceite_em, 'calculo', r.calculo, 'observacao', r.observacao, 'respondido_em', r.respondido_em,
        'efetivado_em', r.efetivado_em, 'titulos_cancelados', r.titulos_cancelados, 'titulos_criados', r.titulos_criados,
        'created_at', r.created_at) ORDER BY r.created_at DESC)
      FROM public.contratos_rescisoes r WHERE r.empresa_id = v AND r.cliente_id = p_cliente_id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.fn_contrato_cliente_salvar(p_cliente_id uuid, p_dados jsonb, p_empresa_id uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id); o uuid := nullif(p_dados->>'oferta_id','')::uuid;
BEGIN
  IF v IS NULL OR NOT public.fn_cliente_da_empresa(v, p_cliente_id) THEN RAISE EXCEPTION 'Sem permissão para este cliente.'; END IF;
  IF o IS NOT NULL THEN
    IF public.fn_rescisao_contrato(v,p_cliente_id,o) IS NULL THEN RAISE EXCEPTION 'A Oferta não é um contrato recorrente deste cliente.'; END IF;
    INSERT INTO public.clientes_contratos_ofertas AS c (empresa_id,cliente_id,oferta_id,numero,inicio,vigencia_meses,prazo_indeterminado,taxa_ativacao,aviso_dias,mensalidade,updated_by)
    VALUES(v,p_cliente_id,o,p_dados->>'numero',nullif(p_dados->>'inicio','')::date,nullif(p_dados->>'vigencia_meses','')::int,coalesce((p_dados->>'prazo_indeterminado')::boolean,false),coalesce(nullif(p_dados->>'taxa_ativacao','')::numeric,0),coalesce(nullif(p_dados->>'aviso_dias','')::int,30),coalesce(nullif(p_dados->>'mensalidade','')::numeric,0),auth.uid())
    ON CONFLICT(empresa_id,cliente_id,oferta_id) DO UPDATE SET numero=excluded.numero,inicio=excluded.inicio,vigencia_meses=excluded.vigencia_meses,prazo_indeterminado=excluded.prazo_indeterminado,taxa_ativacao=excluded.taxa_ativacao,aviso_dias=excluded.aviso_dias,mensalidade=excluded.mensalidade,updated_at=now(),updated_by=auth.uid();
    RETURN;
  END IF;
  INSERT INTO public.clientes_contratos AS c (empresa_id, cliente_id, numero, inicio, vigencia_meses, taxa_ativacao, aviso_dias, mensalidade, observacao, updated_by)
  VALUES (v, p_cliente_id, NULLIF(p_dados->>'numero',''), NULLIF(p_dados->>'inicio','')::date,
          NULLIF(p_dados->>'vigencia_meses','')::int, COALESCE(NULLIF(p_dados->>'taxa_ativacao','')::numeric, 0),
          COALESCE(NULLIF(p_dados->>'aviso_dias','')::int, 30), COALESCE(NULLIF(p_dados->>'mensalidade','')::numeric, 0),
          NULLIF(p_dados->>'observacao',''), auth.uid())
  ON CONFLICT (empresa_id, cliente_id) DO UPDATE SET numero = EXCLUDED.numero, inicio = EXCLUDED.inicio,
    vigencia_meses = EXCLUDED.vigencia_meses, taxa_ativacao = EXCLUDED.taxa_ativacao, aviso_dias = EXCLUDED.aviso_dias,
    mensalidade = EXCLUDED.mensalidade, observacao = EXCLUDED.observacao, updated_at = now(), updated_by = auth.uid();
END $$;


CREATE OR REPLACE FUNCTION public.fn_rescisao_link_contrato(p_cliente_id uuid,p_oferta_id uuid,p_empresa_id uuid DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid:=fin_rpc_empresa(p_empresa_id); t text; c jsonb;
BEGIN
 IF v IS NULL OR NOT fn_cliente_da_empresa(v,p_cliente_id) THEN RAISE EXCEPTION 'Sem permissão'; END IF;
 c:=fn_rescisao_contrato(v,p_cliente_id,p_oferta_id);
 IF c IS NULL OR (c->>'rescindido')::boolean THEN RAISE EXCEPTION 'Selecione um contrato recorrente ativo.'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext(v::text||p_cliente_id::text||coalesce(p_oferta_id::text,'legado')));
 IF EXISTS(SELECT 1 FROM contratos_rescisoes r WHERE r.empresa_id=v AND r.cliente_id=p_cliente_id AND r.oferta_id IS NOT DISTINCT FROM p_oferta_id AND r.status IN ('respondido','em_retencao','efetivado')) THEN RAISE EXCEPTION 'Este contrato já tem uma solicitação respondida ou efetivada.'; END IF;
 SELECT r.token INTO t FROM contratos_rescisoes r WHERE r.empresa_id=v AND r.cliente_id=p_cliente_id AND r.oferta_id IS NOT DISTINCT FROM p_oferta_id AND r.status='aguardando_cliente' AND r.token IS NOT NULL ORDER BY r.created_at DESC LIMIT 1;
 IF t IS NULL THEN
 t:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 INSERT INTO contratos_rescisoes(empresa_id,cliente_id,oferta_id,token,canal,created_by) VALUES(v,p_cliente_id,p_oferta_id,t,'link_sindico',auth.uid());
 END IF;
 RETURN t;
END $$;
CREATE OR REPLACE FUNCTION public.fn_rescisao_registrar(p_cliente_id uuid, p_dados jsonb, p_calculo jsonb, p_empresa_id uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id); rid uuid; o uuid:=nullif(p_dados->>'oferta_id','')::uuid; c jsonb;
BEGIN
  IF v IS NULL OR NOT public.fn_cliente_da_empresa(v, p_cliente_id) THEN RAISE EXCEPTION 'Sem permissão para este cliente.'; END IF;
  c:=fn_rescisao_contrato(v,p_cliente_id,o);
  IF c IS NULL OR (c->>'rescindido')::boolean THEN RAISE EXCEPTION 'Selecione um contrato recorrente ativo.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(v::text||p_cliente_id::text||coalesce(o::text,'legado')));
  IF EXISTS(SELECT 1 FROM contratos_rescisoes r WHERE r.empresa_id=v AND r.cliente_id=p_cliente_id AND r.oferta_id IS NOT DISTINCT FROM o AND r.status IN ('respondido','em_retencao','efetivado')) THEN RAISE EXCEPTION 'Este contrato já tem uma solicitação em análise.'; END IF;
  INSERT INTO public.contratos_rescisoes (empresa_id, cliente_id, oferta_id, status, canal, observacao, created_by)
  VALUES (v, p_cliente_id, o, 'respondido', COALESCE(NULLIF(p_dados->>'canal',''), 'email'), NULLIF(btrim(p_dados->>'observacao'),''), auth.uid())
  RETURNING id INTO rid;
  PERFORM public.fn_rescisao_aplicar(rid, p_dados, p_calculo, NULL);
  RETURN rid;
END $$;

CREATE OR REPLACE FUNCTION public.fn_rescisao_publica_ver(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.contratos_rescisoes; c jsonb; e jsonb;
BEGIN
  IF p_token IS NULL OR length(p_token) < 32 THEN RETURN jsonb_build_object('encontrado', false); END IF;
  r := (SELECT z FROM public.contratos_rescisoes z WHERE token = p_token);
  IF r.id IS NULL OR r.status = 'descartado' THEN RETURN jsonb_build_object('encontrado', false); END IF;
  SELECT to_jsonb(x) INTO c FROM public.empresas x WHERE x.id = r.cliente_id;
  SELECT to_jsonb(x) INTO e FROM public.empresas x WHERE x.id = r.empresa_id;
  RETURN jsonb_build_object('encontrado', true, 'status', r.status, 'respondido_em', r.respondido_em,
    'protocolo', upper(left(r.id::text, 8)),
    'cliente_nome', COALESCE(NULLIF(c->>'nome_fantasia',''), NULLIF(c->>'razao_social',''), c->>'nome'),
    'empresa_nome', COALESCE(NULLIF(e->>'nome_fantasia',''), NULLIF(e->>'razao_social',''), e->>'nome'),
    'empresa_logo', COALESCE(e->>'logo_url', e->>'logo'),
    'oferta_id',r.oferta_id, 'contratacoes',CASE WHEN r.status='aguardando_cliente' THEN public.fn_rescisao_contratacoes(r.empresa_id,r.cliente_id) ELSE '[]'::jsonb END,
    'contrato', CASE WHEN r.status = 'aguardando_cliente' THEN public.fn_rescisao_contrato(r.empresa_id,r.cliente_id,r.oferta_id) - 'observacao' ELSE NULL END);
END $$;

CREATE OR REPLACE FUNCTION public.fn_rescisao_publica_enviar(p_token text, p_dados jsonb, p_calculo jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.contratos_rescisoes; ip text; o uuid; c jsonb;
BEGIN
  r := (SELECT z FROM public.contratos_rescisoes z WHERE token = p_token FOR UPDATE);
  IF r.id IS NULL OR p_token IS NULL OR length(p_token) < 32 THEN RAISE EXCEPTION 'Link inválido.'; END IF;
  IF r.status <> 'aguardando_cliente' THEN RAISE EXCEPTION 'Este diagnóstico já foi respondido.'; END IF;
  o:=nullif(p_dados->>'oferta_id','')::uuid;
  IF r.oferta_id IS NOT NULL AND r.oferta_id IS DISTINCT FROM o THEN RAISE EXCEPTION 'Contrato diferente do link.'; END IF;
  c:=fn_rescisao_contrato(r.empresa_id,r.cliente_id,o);
  IF c IS NULL OR (c->>'rescindido')::boolean THEN RAISE EXCEPTION 'Selecione um contrato recorrente ativo.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(r.empresa_id::text||r.cliente_id::text||coalesce(o::text,'legado')));
  IF EXISTS(SELECT 1 FROM contratos_rescisoes x WHERE x.id<>r.id AND x.empresa_id=r.empresa_id AND x.cliente_id=r.cliente_id AND x.oferta_id IS NOT DISTINCT FROM o AND x.status IN ('respondido','em_retencao','efetivado')) THEN RAISE EXCEPTION 'Este contrato já tem uma solicitação em análise.'; END IF;
  UPDATE contratos_rescisoes SET oferta_id=o WHERE id=r.id;
  BEGIN ip := split_part(current_setting('request.headers', true)::json->>'x-forwarded-for', ',', 1);
  EXCEPTION WHEN OTHERS THEN ip := NULL; END;
  PERFORM public.fn_rescisao_aplicar(r.id, p_dados - 'data_solicitacao', p_calculo, NULLIF(btrim(ip),''));
  RETURN jsonb_build_object('protocolo', upper(left(r.id::text, 8)));
END $$;



-- Pedidos antigos sem origem podem ser vinculados pela equipe, nunca por inferência de última Oferta.
CREATE OR REPLACE FUNCTION public.fn_rescisao_vincular_contrato(p_id uuid,p_oferta_id uuid,p_empresa_id uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid:=fin_rpc_empresa(p_empresa_id); r public.contratos_rescisoes; c jsonb;
BEGIN
 r:=(SELECT x FROM contratos_rescisoes x WHERE x.id=p_id AND x.empresa_id=v FOR UPDATE);
 IF v IS NULL OR r.id IS NULL THEN RAISE EXCEPTION 'Sem permissão'; END IF;
 IF r.oferta_id IS NOT NULL OR r.status NOT IN ('respondido','em_retencao','aguardando_cliente') THEN RAISE EXCEPTION 'Só pedidos antigos sem contrato podem ser vinculados.'; END IF;
 c:=fn_rescisao_contrato(v,r.cliente_id,p_oferta_id);
 IF c IS NULL OR coalesce((c->>'rescindido')::boolean,false) OR coalesce((c->>'em_analise')::boolean,false) THEN RAISE EXCEPTION 'Selecione um contrato recorrente ativo sem outra solicitação em análise.'; END IF;
 UPDATE contratos_rescisoes SET oferta_id=p_oferta_id,calculo=NULL WHERE id=p_id;
END $$;
REVOKE ALL ON FUNCTION public.fn_rescisao_vincular_contrato(uuid,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_rescisao_vincular_contrato(uuid,uuid,uuid) TO authenticated;

-- Plano calculado novamente no banco com dados salvos; não confiar nos IDs/valores enviados pelo navegador.
CREATE OR REPLACE FUNCTION public.fn_rescisao_plano(v uuid,p_cliente uuid,p_oferta uuid,p_data date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE c jsonb:=fn_rescisao_contrato(v,p_cliente,p_oferta); corte date; fim date; taxa numeric:=0; mensal numeric;
 n int; existentes int; novos jsonb:='[]'; ids jsonb; k int;
BEGIN
 IF c IS NULL THEN RAISE EXCEPTION 'Contrato recorrente não encontrado. Selecione o contrato correto.'; END IF;
 IF c->>'inicio' IS NULL OR (coalesce((c->>'vigencia_meses')::int,0)<=0 AND NOT coalesce((c->>'prazo_indeterminado')::boolean,false)) THEN RAISE EXCEPTION 'Complete o início e a vigência do contrato antes de efetivar.'; END IF;
 corte:=p_data+coalesce((c->>'aviso_dias')::int,30);
 fim:=((c->>'inicio')::date + make_interval(months=>coalesce((c->>'vigencia_meses')::int,0)))::date;
 IF NOT coalesce((c->>'prazo_indeterminado')::boolean,false) AND p_data<fim THEN taxa:=coalesce((c->>'taxa_ativacao')::numeric,0); END IF;
 mensal:=coalesce((c->>'mensalidade')::numeric,0); n:=ceil(coalesce((c->>'aviso_dias')::numeric,30)/30)::int;
 SELECT count(*) INTO existentes FROM financeiro_titulos t WHERE t.empresa_id=v AND t.parceiro_id=p_cliente AND t.tipo='receber' AND t.status<>'cancelado'
 AND rescisao_titulo_mensal(t.categoria) AND t.vencimento>p_data AND t.vencimento<=corte
 AND ((p_oferta IS NOT NULL AND t.origem_tipo='oferta' AND t.origem_id=p_oferta) OR (p_oferta IS NULL AND coalesce(t.origem_tipo,'manual')<>'oferta'));
 SELECT coalesce(jsonb_agg(t.id),'[]'::jsonb) INTO ids FROM financeiro_titulos t WHERE t.empresa_id=v AND t.parceiro_id=p_cliente AND t.tipo='receber' AND t.status='aberto'
 AND coalesce(nullif(to_jsonb(t)->>'valor_pago','')::numeric,0)=0 AND rescisao_titulo_mensal(t.categoria) AND t.vencimento>corte
 AND ((p_oferta IS NOT NULL AND t.origem_tipo='oferta' AND t.origem_id=p_oferta) OR (p_oferta IS NULL AND coalesce(t.origem_tipo,'manual')<>'oferta'));
 IF taxa>0 THEN novos:=novos||jsonb_build_array(jsonb_build_object('descricao','Rescisão contratual — Taxa de ativação (rescisão antecipada)','categoria','Rescisão contratual','vencimento',p_data+10,'valor',round(taxa,2))); END IF;
 IF mensal>0 THEN FOR k IN existentes+1..n LOOP
 novos:=novos||jsonb_build_array(jsonb_build_object('descricao',format('Rescisão contratual — Mensalidade do aviso prévio %s/%s',k,n),'categoria','Mensalidade de contrato','vencimento',(p_data+make_interval(months=>k))::date,'valor',round(mensal,2)));
 END LOOP; END IF;
 RETURN jsonb_build_object('cancelar',ids,'novos',novos,'dataCorte',corte,'taxa',taxa,'oferta_id',p_oferta);
END $$;
CREATE OR REPLACE FUNCTION public.fn_rescisao_efetivar(p_id uuid, p_cancelar uuid[], p_novos jsonb, p_calculo jsonb, p_empresa_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id); r public.contratos_rescisoes; nc int := 0; nn int := 0; x jsonb; plano jsonb;
BEGIN
  IF v IS NULL THEN RAISE EXCEPTION 'Sem permissão.'; END IF;
  r := (SELECT z FROM public.contratos_rescisoes z WHERE id = p_id AND empresa_id = v FOR UPDATE);
  IF r.id IS NULL THEN RAISE EXCEPTION 'Rescisão não encontrada.'; END IF;
  IF r.status = 'efetivado' THEN RAISE EXCEPTION 'Esta rescisão já foi efetivada.'; END IF;
  IF r.status NOT IN ('respondido','em_retencao') THEN RAISE EXCEPTION 'O diagnóstico ainda não foi respondido.'; END IF;

  IF coalesce((fn_rescisao_contrato(v,r.cliente_id,r.oferta_id)->>'rescindido')::boolean,false) THEN RAISE EXCEPTION 'Este contrato já foi rescindido.'; END IF;
  -- Serializar rescisões do mesmo contrato e proteger títulos contra baixa concorrente.
  PERFORM pg_advisory_xact_lock(hashtext(v::text||r.cliente_id::text||coalesce(r.oferta_id::text,'legado')));
  PERFORM t.id FROM financeiro_titulos t WHERE t.empresa_id=v AND t.parceiro_id=r.cliente_id AND t.tipo='receber' FOR UPDATE;
  IF coalesce((fn_rescisao_contrato(v,r.cliente_id,r.oferta_id)->>'rescindido')::boolean,false) THEN RAISE EXCEPTION 'Este contrato já foi rescindido.'; END IF;
  plano:=fn_rescisao_plano(v,r.cliente_id,r.oferta_id,r.data_solicitacao);
  IF EXISTS(SELECT 1 FROM unnest(coalesce(p_cancelar,'{}')) a WHERE NOT (plano->'cancelar' @> to_jsonb(ARRAY[a]))) THEN RAISE EXCEPTION 'O lote inclui título fora do contrato recorrente ou não elegível. Atualize o painel.'; END IF;
  UPDATE public.financeiro_titulos t SET status = 'cancelado'
   WHERE t.id IN (SELECT jsonb_array_elements_text(plano->'cancelar')::uuid) AND t.empresa_id = v AND t.parceiro_id = r.cliente_id
     AND t.tipo = 'receber' AND t.status = 'aberto';
  GET DIAGNOSTICS nc = ROW_COUNT;

  FOR x IN SELECT a FROM jsonb_array_elements(plano->'novos') a LOOP
    IF COALESCE((x->>'valor')::numeric, 0) <= 0 THEN CONTINUE; END IF;
    INSERT INTO public.financeiro_titulos (empresa_id, tipo, descricao, categoria, vencimento, valor, parceiro_id, origem_tipo, origem_id, parcela_n, status)
    VALUES (v, 'receber', left(x->>'descricao', 200), COALESCE(NULLIF(x->>'categoria',''), 'Rescisão contratual'),
            (x->>'vencimento')::date, round((x->>'valor')::numeric, 2), r.cliente_id, 'manual', r.id, 1, 'aberto');
    nn := nn + 1;
  END LOOP;

  UPDATE public.contratos_rescisoes SET status = 'efetivado', efetivado_em = now(), efetivado_por = auth.uid(),
    titulos_cancelados = nc, titulos_criados = nn, calculo = plano WHERE id = r.id;

  BEGIN
    INSERT INTO public.crm_interacoes (empresa_id, cliente_id, tipo, texto, ocorrido_em, usuario_id)
    VALUES (v, r.cliente_id, 'nota', 'Rescisão contratual efetivada. Motivo: ' || COALESCE(r.motivo_outro, r.motivo, '—')
      || ' · NPS ' || COALESCE(r.nps::text, '—') || ' · ' || nc || ' título(s) cancelado(s), ' || nn || ' lançado(s).', now(), auth.uid());
  EXCEPTION WHEN OTHERS THEN NULL; -- CRM do cliente ainda não instalado: não impede a rescisão
  END;
  RETURN jsonb_build_object('cancelados', nc, 'criados', nn);
END $$;


-- Impedir que rotinas de renovação/reimportação recriem mensalidades após o encerramento.
CREATE OR REPLACE FUNCTION public.rescisao_bloquear_mensalidade() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 -- Baixas de títulos preservados continuam permitidas; só impedir criação/reabertura ou troca de vínculo/data.
 IF TG_OP='UPDATE' AND OLD.status<>'cancelado' AND NEW.vencimento IS NOT DISTINCT FROM OLD.vencimento
 AND NEW.categoria IS NOT DISTINCT FROM OLD.categoria AND NEW.origem_tipo IS NOT DISTINCT FROM OLD.origem_tipo
 AND NEW.origem_id IS NOT DISTINCT FROM OLD.origem_id THEN RETURN NEW; END IF;
 IF NEW.tipo='receber' AND NEW.status<>'cancelado' AND rescisao_titulo_mensal(NEW.categoria) AND EXISTS(
 SELECT 1 FROM contratos_rescisoes r WHERE r.empresa_id=NEW.empresa_id AND r.cliente_id=NEW.parceiro_id AND r.status='efetivado'
 AND NEW.vencimento>(r.calculo->>'dataCorte')::date
 AND ((r.oferta_id IS NOT NULL AND NEW.origem_tipo='oferta' AND NEW.origem_id=r.oferta_id)
 OR (r.oferta_id IS NULL AND coalesce(NEW.origem_tipo,'manual')<>'oferta' AND NEW.origem_id IS DISTINCT FROM r.id))
 ) THEN RAISE EXCEPTION 'Mensalidade posterior ao encerramento do contrato. Produtos e serviços pontuais não são afetados.'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS rescisao_bloquear_mensalidade ON public.financeiro_titulos;
CREATE TRIGGER rescisao_bloquear_mensalidade BEFORE INSERT OR UPDATE OF status,vencimento,categoria,origem_id,origem_tipo ON public.financeiro_titulos FOR EACH ROW EXECUTE FUNCTION rescisao_bloquear_mensalidade();
REVOKE ALL ON FUNCTION public.fn_rescisao_contratacoes(uuid,uuid),public.fn_rescisao_contrato(uuid,uuid,uuid),public.fn_rescisao_plano(uuid,uuid,uuid,date),public.rescisao_bloquear_mensalidade() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.fn_rescisao_link_contrato(uuid,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_rescisao_link_contrato(uuid,uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_rescisao_criar_link(p_cliente_id uuid,p_empresa_id uuid DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid:=fin_rpc_empresa(p_empresa_id); c jsonb:=fn_contrato_cliente_base(v,p_cliente_id);
BEGIN
 IF v IS NULL OR NOT coalesce((c->>'apto')::boolean,false) THEN RAISE EXCEPTION 'Selecione um contrato recorrente ativo.'; END IF;
 RETURN fn_rescisao_link_contrato(p_cliente_id,nullif(c->>'oferta_id','')::uuid,p_empresa_id);
END $$;

-- O portal não bloqueia outro contrato mensal só porque uma contratação já foi rescindida.
CREATE OR REPLACE FUNCTION public.fn_rescisao_portal_sindico(p_condominio uuid,p_abrir boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid; t text; r public.contratos_rescisoes; ativos int;
BEGIN
 IF p_condominio IS NULL OR NOT cond_atend_eh_gestor(p_condominio) THEN RAISE EXCEPTION 'Sem permissão'; END IF;
 SELECT c.empresa_id INTO v FROM clientes_contratos_ofertas c WHERE c.cliente_id=p_condominio ORDER BY c.updated_at DESC LIMIT 1;
 IF v IS NULL THEN SELECT c.empresa_id INTO v FROM clientes_contratos c WHERE c.cliente_id=p_condominio ORDER BY c.updated_at DESC LIMIT 1; END IF;
 IF v IS NULL THEN SELECT f.empresa_id INTO v FROM financeiro_titulos f WHERE f.parceiro_id=p_condominio AND f.tipo='receber' ORDER BY f.vencimento DESC LIMIT 1; END IF;
 IF v IS NULL THEN SELECT p.empresa_id INTO v FROM parceiros p WHERE p.id=p_condominio; END IF;
 IF v IS NULL OR v=p_condominio THEN RETURN jsonb_build_object('disponivel',false); END IF;
 SELECT count(*) INTO ativos FROM jsonb_array_elements(fn_rescisao_contratacoes(v,p_condominio)) c
 WHERE (c->>'apto')::boolean AND NOT coalesce((c->>'rescindido')::boolean,false) AND NOT coalesce((c->>'em_analise')::boolean,false);
 IF ativos=0 THEN
  r:=(SELECT x FROM contratos_rescisoes x WHERE x.empresa_id=v AND x.cliente_id=p_condominio AND x.status IN ('respondido','em_retencao','efetivado') ORDER BY x.created_at DESC LIMIT 1);
  RETURN jsonb_build_object('disponivel',r.id IS NOT NULL,'status',r.status,'protocolo',upper(left(r.id::text,8)));
 END IF;
 IF NOT p_abrir THEN RETURN jsonb_build_object('disponivel',true,'status',null); END IF;
 PERFORM pg_advisory_xact_lock(hashtext(v::text||p_condominio::text||'portal'));
 SELECT x.token INTO t FROM contratos_rescisoes x WHERE x.empresa_id=v AND x.cliente_id=p_condominio AND x.status='aguardando_cliente' AND x.oferta_id IS NULL AND x.token IS NOT NULL ORDER BY x.created_at DESC LIMIT 1;
 IF t IS NULL THEN
  t:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  INSERT INTO contratos_rescisoes(empresa_id,cliente_id,token,canal,created_by) VALUES(v,p_condominio,t,'portal_sindico',auth.uid());
 END IF;
 RETURN jsonb_build_object('disponivel',true,'status','aguardando_cliente','token',t);
END $$;
REVOKE ALL ON FUNCTION public.fn_rescisao_portal_sindico(uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_rescisao_portal_sindico(uuid,boolean) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
