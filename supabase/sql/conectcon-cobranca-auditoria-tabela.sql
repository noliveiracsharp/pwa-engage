-- Auditoria de cobrança em tabela + selo de envio na lista de Contas a Receber.
-- Execute no SQL Editor depois de conectcon-cobranca-envio-direto.sql. Idempotente; só leitura.
DROP FUNCTION IF EXISTS public.fn_cobranca_auditoria(uuid);
DROP FUNCTION IF EXISTS public.fn_cobranca_auditoria(uuid, date, date);
CREATE FUNCTION public.fn_cobranca_auditoria(p_empresa_id uuid, p_de date DEFAULT NULL, p_ate date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid:=public.fin_rpc_empresa(p_empresa_id); result jsonb; BEGIN
  IF v IS NULL OR NOT coalesce(public.cond_financeiro_permissao('ler','/financeiro/receber'),false) THEN RAISE EXCEPTION 'Empresa não autorizada.'; END IF;
  WITH env AS (
    SELECT e.id,e.titulo_id,e.etapa_dias,e.canal,e.destino,e.status,e.erro,e.enviado_em,e.aberto_em,e.aberturas,e.origem,
           t.descricao,t.valor,t.vencimento,
           coalesce(nullif(p.nome_fantasia,''),p.razao_social) AS cliente, p.documento
      FROM public.cobranca_envios e
      JOIN public.financeiro_titulos t ON t.id=e.titulo_id AND t.empresa_id=v
      LEFT JOIN public.parceiros p ON p.id=t.parceiro_id
     WHERE e.empresa_id=v
       AND (p_de IS NULL OR e.enviado_em >= p_de::timestamptz)
       AND (p_ate IS NULL OR e.enviado_em < (p_ate + 1)::timestamptz)
     ORDER BY e.enviado_em DESC LIMIT 2000)
  SELECT jsonb_build_object(
    'envios',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.enviado_em DESC) FROM env e),'[]'::jsonb),
    'leituras',coalesce((SELECT jsonb_agg(jsonb_build_object('envio_id',l.envio_id,'documento',l.documento,'lido_em',l.lido_em) ORDER BY l.lido_em DESC)
      FROM public.cobranca_leituras l JOIN env e ON e.id=l.envio_id WHERE l.empresa_id=v),'[]'::jsonb)) INTO result;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.fn_cobranca_auditoria(uuid,date,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_cobranca_auditoria(uuid,date,date) TO authenticated;

-- Último envio por título e canal (selo na linha do título).
CREATE OR REPLACE FUNCTION public.fn_cobranca_ultimos_envios(p_empresa_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid:=public.fin_rpc_empresa(p_empresa_id); BEGIN
  IF v IS NULL OR NOT coalesce(public.cond_financeiro_permissao('ler','/financeiro/receber'),false) THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('titulo_id',x.titulo_id,'canal',x.canal,'status',x.status,'enviado_em',x.enviado_em,'lido',x.lido))
    FROM (SELECT DISTINCT ON (e.titulo_id,e.canal) e.titulo_id,e.canal,e.status,e.enviado_em,
                 (e.aberto_em IS NOT NULL OR coalesce(e.aberturas,0)>0 OR e.status='aberto') AS lido
            FROM public.cobranca_envios e WHERE e.empresa_id=v AND e.enviado_em >= now() - interval '120 days'
           ORDER BY e.titulo_id,e.canal,e.enviado_em DESC) x),'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.fn_cobranca_ultimos_envios(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_cobranca_ultimos_envios(uuid) TO authenticated;
CREATE INDEX IF NOT EXISTS cobranca_envios_empresa_data ON public.cobranca_envios(empresa_id, enviado_em DESC);
NOTIFY pgrst,'reload schema';
