-- Executar inteiro no SQL Editor. Seguro para rodar mais de uma vez.
-- 1) Corrige "column reference chave is ambiguous" ao salvar rascunhos de nota.
-- 2) Guarda tokens Focus NFe de Homologação e Produção; o ambiente ativo da régua escolhe qual vale.
BEGIN;

ALTER TABLE public.cobranca_segredos ADD COLUMN IF NOT EXISTS fiscal_token_homologacao text;
ALTER TABLE public.cobranca_segredos ADD COLUMN IF NOT EXISTS fiscal_token_producao text;

-- Token atual vira o do ambiente que estava ativo (não perde nada).
UPDATE public.cobranca_segredos s SET
  fiscal_token_producao = coalesce(s.fiscal_token_producao, CASE WHEN coalesce(r.fiscal_ambiente,'homologacao')='producao' THEN s.fiscal_token END),
  fiscal_token_homologacao = coalesce(s.fiscal_token_homologacao, CASE WHEN coalesce(r.fiscal_ambiente,'homologacao')<>'producao' THEN s.fiscal_token END)
FROM public.cobranca_regua r WHERE r.empresa_id = s.empresa_id AND s.fiscal_token IS NOT NULL;

-- fiscal_token (lido pelas funções de emissão) sempre espelha o token do ambiente ativo.
CREATE OR REPLACE FUNCTION public.fiscal_token_sincronizar(p_empresa uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
  UPDATE public.cobranca_segredos s SET fiscal_token = CASE
    WHEN coalesce((SELECT r.fiscal_ambiente FROM public.cobranca_regua r WHERE r.empresa_id=p_empresa),'homologacao')='producao'
    THEN s.fiscal_token_producao ELSE s.fiscal_token_homologacao END
  WHERE s.empresa_id=p_empresa;
$$;
REVOKE ALL ON FUNCTION public.fiscal_token_sincronizar(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fiscal_token_trigger_regua() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN PERFORM public.fiscal_token_sincronizar(NEW.empresa_id); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS fiscal_token_ambiente ON public.cobranca_regua;
CREATE TRIGGER fiscal_token_ambiente AFTER INSERT OR UPDATE OF fiscal_ambiente ON public.cobranca_regua
FOR EACH ROW EXECUTE FUNCTION public.fiscal_token_trigger_regua();

-- Salva os tokens (vazio = mantém o atual).
CREATE OR REPLACE FUNCTION public.cobranca_salvar_tokens_fiscais(p_homologacao text, p_producao text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid := public.cobranca_minha_empresa();
BEGIN
  IF v IS NULL THEN RAISE EXCEPTION 'Empresa não identificada.'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.cobranca_segredos WHERE empresa_id=v) THEN INSERT INTO public.cobranca_segredos(empresa_id) VALUES (v); END IF;
  UPDATE public.cobranca_segredos SET
    fiscal_token_homologacao = coalesce(nullif(trim(p_homologacao),''), fiscal_token_homologacao),
    fiscal_token_producao = coalesce(nullif(trim(p_producao),''), fiscal_token_producao)
  WHERE empresa_id = v;
  PERFORM public.fiscal_token_sincronizar(v);
END $$;
REVOKE ALL ON FUNCTION public.cobranca_salvar_tokens_fiscais(text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cobranca_salvar_tokens_fiscais(text,text) TO authenticated;

-- Quais tokens estão cadastrados (nunca devolve o valor).
CREATE OR REPLACE FUNCTION public.cobranca_tokens_fiscais_resumo() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT jsonb_build_object(
    'homologacao', coalesce((SELECT s.fiscal_token_homologacao IS NOT NULL FROM public.cobranca_segredos s WHERE s.empresa_id=public.cobranca_minha_empresa()), false),
    'producao', coalesce((SELECT s.fiscal_token_producao IS NOT NULL FROM public.cobranca_segredos s WHERE s.empresa_id=public.cobranca_minha_empresa()), false));
$$;
REVOKE ALL ON FUNCTION public.cobranca_tokens_fiscais_resumo() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cobranca_tokens_fiscais_resumo() TO authenticated;

-- Correção da ambiguidade em fn_fiscal_rascunhos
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

COMMIT;
