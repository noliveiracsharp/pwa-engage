-- Rodar após conectcon-notas-venda-parcelas-corrigir.sql. Reaplicável.
-- Preserva notas canceladas, pagamentos, boletos, rateio e nao_emitir_nf.
BEGIN;

-- Um único vínculo serve à leitura e à limpeza: empresa + título ou venda/pagador.
CREATE OR REPLACE FUNCTION public.fiscal_nota_do_titulo(p_nota uuid,p_titulo uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS (
  SELECT 1 FROM notas_fiscais n JOIN financeiro_titulos t ON t.empresa_id=n.empresa_id
  WHERE n.id=p_nota AND t.id=p_titulo AND t.tipo='receber' AND (
   n.titulo_id=t.id OR (n.titulo_id IS NULL AND n.orcamento_id=t.origem_id AND t.origem_tipo='oferta'
    AND t.categoria IS DISTINCT FROM 'Mensalidade de contrato' AND t.status IS DISTINCT FROM 'cancelado'
    AND (n.competencia IS NULL OR coalesce(n.chave_origem,'') LIKE '%:implantacao')
    AND (n.parceiro_id=t.parceiro_id OR (
     (SELECT count(DISTINCT x.parceiro_id) FROM financeiro_titulos x WHERE x.empresa_id=t.empresa_id
      AND x.tipo='receber' AND x.origem_tipo='oferta' AND x.origem_id=t.origem_id
      AND x.status IS DISTINCT FROM 'cancelado' AND x.categoria IS DISTINCT FROM 'Mensalidade de contrato')=1
     AND NOT EXISTS (SELECT 1 FROM financeiro_titulos x WHERE x.empresa_id=t.empresa_id
      AND x.tipo='receber' AND x.origem_tipo='oferta' AND x.origem_id=t.origem_id AND x.parceiro_id=n.parceiro_id
      AND x.status IS DISTINCT FROM 'cancelado' AND x.categoria IS DISTINCT FROM 'Mensalidade de contrato')
    )))
  )
 )
$$;
REVOKE ALL ON FUNCTION public.fiscal_nota_do_titulo(uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.fiscal_limpar_nota_cancelada(p_nota uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE n record; t record; numero_ativo text; serie_ativa text; valor_ativo numeric;
BEGIN
 SELECT id,empresa_id,tipo,status,numero,ref,titulo_id,orcamento_id FROM notas_fiscais WHERE id=p_nota INTO n;
 IF n.id IS NULL OR n.status<>'cancelada' THEN RETURN; END IF;
 FOR t IN SELECT ft.id,ft.nfe_numero,ft.nfse_numero,ft.nota_ref FROM financeiro_titulos ft
  WHERE ft.empresa_id=n.empresa_id AND (n.titulo_id=ft.id OR n.orcamento_id=ft.origem_id) AND public.fiscal_nota_do_titulo(n.id,ft.id) ORDER BY ft.id FOR UPDATE
 LOOP
  SELECT string_agg(DISTINCT a.numero,', ' ORDER BY a.numero),
   string_agg(DISTINCT nullif(to_jsonb(a)->>'serie',''),', '),sum(a.valor)
  INTO numero_ativo,serie_ativa,valor_ativo FROM notas_fiscais a
  WHERE a.empresa_id=n.empresa_id AND a.tipo=n.tipo AND a.status='autorizada' AND public.fiscal_nota_do_titulo(a.id,t.id);
  -- Não apagar números manuais nem uma nota substituta já gravada.
  IF n.tipo='nfe' AND n.numero=ANY(regexp_split_to_array(coalesce(t.nfe_numero,''),'\s*,\s*')) THEN
   UPDATE financeiro_titulos SET nfe_numero=numero_ativo,nfe_serie=serie_ativa,nfe_valor=valor_ativo WHERE id=t.id AND empresa_id=n.empresa_id;
  ELSIF n.tipo='nfse' AND n.numero=ANY(regexp_split_to_array(coalesce(t.nfse_numero,''),'\s*,\s*')) THEN
   UPDATE financeiro_titulos SET nfse_numero=numero_ativo,nfse_valor=valor_ativo,nfse_rps=NULL WHERE id=t.id AND empresa_id=n.empresa_id;
  END IF;
  -- Campos de compatibilidade permanecem como histórico, com estado cancelado.
  IF n.tipo='nfse' AND t.nota_ref=n.ref THEN
   UPDATE financeiro_titulos SET nota_status='cancelada' WHERE id=t.id AND empresa_id=n.empresa_id AND nota_ref=n.ref;
  END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.fiscal_limpar_nota_cancelada(uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.fiscal_cancelamento_parcelas() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.status='cancelada' THEN PERFORM public.fiscal_limpar_nota_cancelada(NEW.id); END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fiscal_cancelamento_parcelas() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS fiscal_cancelamento_parcelas ON public.notas_fiscais;
CREATE TRIGGER fiscal_cancelamento_parcelas AFTER INSERT OR UPDATE OF status ON public.notas_fiscais
FOR EACH ROW EXECUTE FUNCTION public.fiscal_cancelamento_parcelas();

-- Retorna também notas da Oferta, incluindo canceladas, com as parcelas exatas associadas.
CREATE OR REPLACE FUNCTION public.fn_fiscal_notas(p_empresa_id uuid,p_titulo_ids uuid[] DEFAULT NULL)
RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid := public.fiscal_autorizar(p_empresa_id,'ler');
BEGIN
 RETURN QUERY SELECT jsonb_build_object('id',n.id,'empresa_id',n.empresa_id,'tipo',n.tipo,'status',n.status,
 'parceiro_id',n.parceiro_id,'orcamento_id',n.orcamento_id,'titulo_id',n.titulo_id,'valor',n.valor,'itens',n.itens,
 'numero',n.numero,'serie',to_jsonb(n)->>'serie','erro',n.erro,'created_at',n.created_at,'pdf_url',n.pdf_url,
 'xml_url',n.xml_url,'competencia',n.competencia,'chave_origem',n.chave_origem,'cliente',coalesce(p.razao_social,p.nome_fantasia),'documento',p.documento,
 'oferta_numero',o.numero,'titulo_descricao',t.descricao,'titulo_ids',coalesce(l.ids,'[]'::jsonb))
 FROM notas_fiscais n LEFT JOIN parceiros p ON p.id=n.parceiro_id LEFT JOIN orcamentos o ON o.id=n.orcamento_id
 LEFT JOIN financeiro_titulos t ON t.id=n.titulo_id
 LEFT JOIN LATERAL (SELECT jsonb_agg(ft.id ORDER BY ft.id) AS ids FROM financeiro_titulos ft
  WHERE ft.empresa_id=v AND (n.titulo_id=ft.id OR n.orcamento_id=ft.origem_id) AND (p_titulo_ids IS NULL OR ft.id=ANY(p_titulo_ids))
   AND public.fiscal_nota_do_titulo(n.id,ft.id)) l ON true
 WHERE n.empresa_id=v AND (p_titulo_ids IS NULL OR l.ids IS NOT NULL)
 ORDER BY n.created_at DESC LIMIT 1000;
END $$;
REVOKE ALL ON FUNCTION public.fn_fiscal_notas(uuid,uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_notas(uuid,uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.fiscal_motor_automatico(p_titulo_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t record; nid uuid;
BEGIN
 SELECT ft.id,ft.empresa_id,ft.parceiro_id,ft.valor,ft.descricao,ft.data_competencia,ft.vencimento,ft.nfe_valor,ft.nota_ref,ft.nfe_numero,ft.nfse_numero,ft.nao_emitir_nf INTO t FROM public.financeiro_titulos ft WHERE ft.id=p_titulo_id AND ft.tipo='receber' FOR UPDATE;
 IF t.id IS NULL THEN RAISE EXCEPTION 'Título inexistente.'; END IF;
 SELECT n.id INTO nid FROM public.notas_fiscais n WHERE n.titulo_id=t.id AND n.tipo='nfse' AND n.status<>'cancelada' ORDER BY n.created_at DESC LIMIT 1;
 IF nid IS NOT NULL THEN RETURN nid; END IF;
 -- Cancelamento nunca autoriza a régua a reemitir: a nova emissão deve ser manual.
 IF EXISTS (SELECT 1 FROM notas_fiscais n WHERE n.empresa_id=t.empresa_id AND n.tipo='nfse'
  AND (n.titulo_id=t.id OR n.orcamento_id=(SELECT origem_id FROM financeiro_titulos WHERE id=t.id))
  AND public.fiscal_nota_do_titulo(n.id,t.id)) THEN RETURN NULL; END IF;
 IF t.nao_emitir_nf IS TRUE OR nullif(t.nfse_numero,'') IS NOT NULL OR nullif(t.nfe_numero,'') IS NOT NULL THEN RETURN NULL; END IF;
 IF coalesce(t.nfe_valor,0)>0 THEN RAISE EXCEPTION 'Título com produtos: gere a prévia fiscal manualmente para separar NF-e e NFS-e.'; END IF;
 IF t.nota_ref IS NOT NULL THEN RETURN NULL; END IF;
 INSERT INTO public.notas_fiscais(empresa_id,tipo,parceiro_id,titulo_id,valor,itens,discriminacao,chave_origem,competencia)
 VALUES(t.empresa_id,'nfse',t.parceiro_id,t.id,t.valor,jsonb_build_array(jsonb_build_object('item_id',NULL,'descricao',t.descricao,'quantidade',1,'valor_unitario',t.valor,'total',t.valor)),t.descricao,'titulo:'||t.id||':nfse',coalesce(t.data_competencia,t.vencimento)) RETURNING id INTO nid;
 RETURN nid;
END $$;
REVOKE ALL ON FUNCTION public.fiscal_motor_automatico(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fiscal_motor_automatico(uuid) TO service_role;


-- Corrigir cancelamentos anteriores, inclusive a 596, sem depender do número específico.
DO $$ DECLARE n record; BEGIN
 FOR n IN SELECT id FROM notas_fiscais WHERE status='cancelada' ORDER BY created_at,id LOOP
  PERFORM public.fiscal_limpar_nota_cancelada(n.id);
 END LOOP;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
