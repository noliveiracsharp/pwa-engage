-- Execute no banco próprio após conectcon-cobranca-auditoria-tabela.sql.
-- Só consultas: não altera notas, títulos, envios nem suas datas. Reaplicável.
BEGIN;
CREATE OR REPLACE FUNCTION public.fn_cobranca_comprovacao(p_empresa_id uuid,p_titulo_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid:=public.fin_rpc_empresa(p_empresa_id); resultado jsonb;
BEGIN
 IF v IS NULL OR NOT coalesce(public.cond_financeiro_permissao('ler','/financeiro/receber'),false)
 OR NOT EXISTS(SELECT 1 FROM public.financeiro_titulos t WHERE t.id=p_titulo_id AND t.empresa_id=v AND t.tipo='receber')
 THEN RAISE EXCEPTION 'Título ou empresa não autorizados.'; END IF;
 WITH env AS (
  SELECT e.id,e.canal,e.destino,e.status,e.erro,e.enviado_em,e.aberto_em,e.aberturas,e.origem
  FROM public.cobranca_envios e WHERE e.empresa_id=v AND e.titulo_id=p_titulo_id
  ORDER BY e.enviado_em DESC,e.id LIMIT 500)
 SELECT jsonb_build_object(
  'envios',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.enviado_em DESC,e.id) FROM env e),'[]'::jsonb),
  'leituras',coalesce((SELECT jsonb_agg(jsonb_build_object('envio_id',l.envio_id,'documento',l.documento,'lido_em',l.lido_em) ORDER BY l.lido_em DESC)
    FROM public.cobranca_leituras l JOIN env e ON e.id=l.envio_id WHERE l.empresa_id=v),'[]'::jsonb),
  'notas',CASE WHEN coalesce(public.cond_financeiro_permissao('ler','/notas_fiscais'),false) THEN
    coalesce((SELECT jsonb_agg(jsonb_build_object('id',n.id,'tipo',n.tipo,'numero',n.numero,'status',n.status,'criada_em',n.created_at,
      'autorizacao_registrada_em',to_jsonb(n)->>'emitida_em') ORDER BY n.created_at DESC)
    FROM public.notas_fiscais n WHERE n.empresa_id=v AND n.titulo_id=p_titulo_id),'[]'::jsonb) ELSE '[]'::jsonb END,
  'limitado',(SELECT count(*)>500 FROM public.cobranca_envios e WHERE e.empresa_id=v AND e.titulo_id=p_titulo_id)) INTO resultado;
 RETURN resultado;
END $$;
REVOKE ALL ON FUNCTION public.fn_cobranca_comprovacao(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_cobranca_comprovacao(uuid,uuid) TO authenticated;

-- Mantém a janela de 120 dias do selo, sem usar sua data como data de leitura.
CREATE OR REPLACE FUNCTION public.fn_cobranca_ultimos_envios(p_empresa_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid:=public.fin_rpc_empresa(p_empresa_id);
BEGIN
 IF v IS NULL OR NOT coalesce(public.cond_financeiro_permissao('ler','/financeiro/receber'),false) THEN RAISE EXCEPTION 'Empresa não autorizada.'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('titulo_id',x.titulo_id,'canal',x.canal,'status',x.status,'enviado_em',x.enviado_em,
   'destino',x.destino,'lido',x.lido,'nota_posterior',
   coalesce(public.cond_financeiro_permissao('ler','/notas_fiscais'),false) AND EXISTS(
    SELECT 1 FROM public.notas_fiscais n WHERE n.empresa_id=v AND n.titulo_id=x.titulo_id AND n.status='autorizada'
    AND nullif(to_jsonb(n)->>'emitida_em','')::timestamptz>x.enviado_em
    AND EXISTS(SELECT 1 FROM public.cobranca_envios anterior WHERE anterior.empresa_id=v AND anterior.titulo_id=x.titulo_id AND anterior.status IN ('enviado','aberto')
      AND anterior.enviado_em<nullif(to_jsonb(n)->>'emitida_em','')::timestamptz)
    AND NOT EXISTS(SELECT 1 FROM public.cobranca_envios e2 WHERE e2.empresa_id=v AND e2.titulo_id=x.titulo_id AND e2.status IN ('enviado','aberto')
      AND e2.enviado_em>=nullif(to_jsonb(n)->>'emitida_em','')::timestamptz))))
  FROM (SELECT DISTINCT ON (e.titulo_id,e.canal) e.titulo_id,e.canal,e.status,e.enviado_em,e.destino,
   (e.aberto_em IS NOT NULL OR coalesce(e.aberturas,0)>0 OR e.status='aberto' OR EXISTS(
     SELECT 1 FROM public.cobranca_leituras l WHERE l.envio_id=e.id AND l.empresa_id=v)) AS lido
   FROM public.cobranca_envios e JOIN public.financeiro_titulos t ON t.id=e.titulo_id AND t.empresa_id=v AND t.tipo='receber'
   WHERE e.empresa_id=v AND e.enviado_em>=now()-interval '120 days'
   ORDER BY e.titulo_id,e.canal,e.enviado_em DESC,e.id) x),'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.fn_cobranca_ultimos_envios(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_cobranca_ultimos_envios(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;