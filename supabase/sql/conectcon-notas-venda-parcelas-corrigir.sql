-- Corrige as parcelas das vendas parceladas que já têm nota autorizada pela Oferta (ex.: Oferta #2026-0036).
-- Todas as parcelas pontuais (não mensalidade) recebem número, série e valor integral das notas;
-- a 1ª parcela fica com a nota e, a partir da 2ª, "Não emitir nota fiscal" fica ligado.
-- Pode rodar quantas vezes quiser. Não altera valores, baixas nem boletos.

-- 1) Lista de notas também passa a trazer a série (o Contas a Receber usa para preencher o quadro).
CREATE OR REPLACE FUNCTION public.fn_fiscal_notas(p_empresa_id uuid, p_titulo_ids uuid[] DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid := public.fiscal_autorizar(p_empresa_id,'ler');
BEGIN
 RETURN QUERY SELECT jsonb_build_object('id',n.id,'empresa_id',n.empresa_id,'tipo',n.tipo,'status',n.status,'parceiro_id',n.parceiro_id,'orcamento_id',n.orcamento_id,'titulo_id',n.titulo_id,
 'valor',n.valor,'itens',n.itens,'numero',n.numero,'serie',to_jsonb(n)->>'serie','erro',n.erro,'created_at',n.created_at,'pdf_url',n.pdf_url,'xml_url',n.xml_url,'competencia',n.competencia,
 'cliente',coalesce(p.razao_social,p.nome_fantasia),'documento',p.documento,'oferta_numero',o.numero,'titulo_descricao',t.descricao)
 FROM public.notas_fiscais n LEFT JOIN public.parceiros p ON p.id=n.parceiro_id LEFT JOIN public.orcamentos o ON o.id=n.orcamento_id LEFT JOIN public.financeiro_titulos t ON t.id=n.titulo_id
 WHERE n.empresa_id=v AND (p_titulo_ids IS NULL OR n.titulo_id=ANY(p_titulo_ids)) ORDER BY n.created_at DESC LIMIT 1000;
END $$;

-- 1b) Emissão automática da régua: parcela que já tem nota registrada (ex.: nota integral da venda)
--     ou marcada "Não emitir nota fiscal" não gera outra nota.
CREATE OR REPLACE FUNCTION public.fiscal_motor_automatico(p_titulo_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t record; nid uuid;
BEGIN
 SELECT ft.id,ft.empresa_id,ft.parceiro_id,ft.valor,ft.descricao,ft.data_competencia,ft.vencimento,ft.nfe_valor,ft.nota_ref,ft.nfe_numero,ft.nfse_numero,ft.nao_emitir_nf INTO t FROM public.financeiro_titulos ft WHERE ft.id=p_titulo_id AND ft.tipo='receber' FOR UPDATE;
 IF t.id IS NULL THEN RAISE EXCEPTION 'Título inexistente.'; END IF;
 SELECT n.id INTO nid FROM public.notas_fiscais n WHERE n.titulo_id=t.id AND n.tipo='nfse' AND n.status<>'cancelada' ORDER BY n.created_at DESC LIMIT 1;
 IF nid IS NOT NULL THEN RETURN nid; END IF;
 IF t.nao_emitir_nf IS TRUE OR nullif(t.nfse_numero,'') IS NOT NULL OR nullif(t.nfe_numero,'') IS NOT NULL THEN RETURN NULL; END IF;
 IF coalesce(t.nfe_valor,0)>0 THEN RAISE EXCEPTION 'Título com produtos: gere a prévia fiscal manualmente para separar NF-e e NFS-e.'; END IF;
 IF t.nota_ref IS NOT NULL THEN RETURN NULL; END IF;
 INSERT INTO public.notas_fiscais(empresa_id,tipo,parceiro_id,titulo_id,valor,itens,discriminacao,chave_origem,competencia)
 VALUES(t.empresa_id,'nfse',t.parceiro_id,t.id,t.valor,jsonb_build_array(jsonb_build_object('item_id',NULL,'descricao',t.descricao,'quantidade',1,'valor_unitario',t.valor,'total',t.valor)),t.descricao,'titulo:'||t.id||':nfse',coalesce(t.data_competencia,t.vencimento)) RETURNING id INTO nid;
 RETURN nid;
END $$;
REVOKE ALL ON FUNCTION public.fiscal_motor_automatico(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fiscal_motor_automatico(uuid) TO service_role;

-- 2) Grava número, série e valor integral nas parcelas.
WITH notas AS (
 SELECT n.empresa_id, n.orcamento_id, n.parceiro_id,
  string_agg(DISTINCT n.numero, ', ') FILTER (WHERE n.tipo='nfe') AS nfe_numero,
  string_agg(DISTINCT nullif(to_jsonb(n)->>'serie',''), ', ') FILTER (WHERE n.tipo='nfe') AS nfe_serie,
  sum(n.valor) FILTER (WHERE n.tipo='nfe') AS nfe_valor,
  string_agg(DISTINCT n.numero, ', ') FILTER (WHERE n.tipo='nfse') AS nfse_numero,
  sum(n.valor) FILTER (WHERE n.tipo='nfse') AS nfse_valor
 FROM public.notas_fiscais n
 WHERE n.status='autorizada' AND n.titulo_id IS NULL AND n.orcamento_id IS NOT NULL
  AND (n.competencia IS NULL OR coalesce(n.chave_origem,'') LIKE '%:implantacao')
 GROUP BY n.empresa_id, n.orcamento_id, n.parceiro_id
), pontuais AS (
 SELECT t.id, t.empresa_id, t.origem_id, t.parceiro_id, t.vencimento,
  count(*) OVER (PARTITION BY t.origem_id) AS qtd,
  (SELECT count(DISTINCT t2.parceiro_id) FROM public.financeiro_titulos t2 WHERE t2.empresa_id=t.empresa_id AND t2.tipo='receber' AND t2.origem_tipo='oferta'
    AND t2.origem_id=t.origem_id AND t2.status IS DISTINCT FROM 'cancelado' AND t2.categoria IS DISTINCT FROM 'Mensalidade de contrato') AS pagadores
 FROM public.financeiro_titulos t
 WHERE t.tipo='receber' AND t.origem_tipo='oferta' AND t.status IS DISTINCT FROM 'cancelado' AND t.categoria IS DISTINCT FROM 'Mensalidade de contrato'
), alvo AS (
 SELECT p.id, nf.nfe_numero, nf.nfe_serie, nf.nfe_valor, nf.nfse_numero, nf.nfse_valor,
  row_number() OVER (PARTITION BY p.origem_id, p.parceiro_id ORDER BY p.vencimento, p.id) AS ordem
 FROM pontuais p JOIN notas nf ON nf.empresa_id=p.empresa_id AND nf.orcamento_id=p.origem_id
  AND (nf.parceiro_id=p.parceiro_id
   OR (p.pagadores=1 AND (SELECT count(*) FROM notas x WHERE x.empresa_id=nf.empresa_id AND x.orcamento_id=nf.orcamento_id)=1
       AND NOT EXISTS(SELECT 1 FROM notas y WHERE y.empresa_id=p.empresa_id AND y.orcamento_id=p.origem_id AND y.parceiro_id=p.parceiro_id)))
)
UPDATE public.financeiro_titulos t SET
 nfe_numero=coalesce(a.nfe_numero,t.nfe_numero), nfe_serie=coalesce(a.nfe_serie,t.nfe_serie), nfe_valor=coalesce(a.nfe_valor,t.nfe_valor),
 nfse_numero=coalesce(a.nfse_numero,t.nfse_numero), nfse_valor=coalesce(a.nfse_valor,t.nfse_valor),
 nao_emitir_nf=(a.ordem>1)
FROM alvo a WHERE t.id=a.id;

NOTIFY pgrst, 'reload schema';

-- 3) Conferência: parcelas das vendas com nota autorizada.
SELECT o.numero AS oferta, t.descricao, t.vencimento, t.valor, t.nfe_numero, t.nfe_serie, t.nfe_valor, t.nfse_numero, t.nfse_valor, t.nao_emitir_nf
FROM public.financeiro_titulos t JOIN public.orcamentos o ON o.id=t.origem_id
WHERE t.tipo='receber' AND t.origem_tipo='oferta' AND t.categoria IS DISTINCT FROM 'Mensalidade de contrato' AND t.status IS DISTINCT FROM 'cancelado'
 AND t.origem_id IN (SELECT orcamento_id FROM public.notas_fiscais WHERE status='autorizada' AND titulo_id IS NULL AND orcamento_id IS NOT NULL)
ORDER BY o.numero, t.vencimento;
