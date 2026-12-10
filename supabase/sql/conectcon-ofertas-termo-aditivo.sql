-- Ofertas de upsell: Termo Aditivo vinculado a um contrato já assinado.
-- Pré-requisito: conectcon-rescisao-contratacoes.sql. Reaplicável.
BEGIN;
ALTER TABLE public.orcamentos ADD COLUMN IF NOT EXISTS tipo_instrumento text NOT NULL DEFAULT 'contrato_integral';
ALTER TABLE public.orcamentos ADD COLUMN IF NOT EXISTS contrato_origem_id uuid;
ALTER TABLE public.orcamentos ADD COLUMN IF NOT EXISTS contrato_origem_numero text;
ALTER TABLE public.orcamentos ADD COLUMN IF NOT EXISTS contrato_origem_data date;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='orcamentos_tipo_instrumento_chk') THEN
    ALTER TABLE public.orcamentos ADD CONSTRAINT orcamentos_tipo_instrumento_chk CHECK (tipo_instrumento IN ('contrato_integral','termo_aditivo'));
  END IF;
END $$;

-- Libera a nova seção 'aditivo' em Documentos → Contrato da Oferta, se houver CHECK antigo em secao.
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid='public.contratos_modelos'::regclass AND contype='c'
           AND pg_get_constraintdef(oid) ILIKE '%secao%' LOOP
    EXECUTE format('ALTER TABLE public.contratos_modelos DROP CONSTRAINT %I', r.conname);
  END LOOP;
EXCEPTION WHEN undefined_table THEN NULL; END $$;

-- Contratos do cliente aptos a receber aditivo (mesma fonte da rescisão).
CREATE OR REPLACE FUNCTION public.fn_oferta_contratos_cliente(p_cliente_id uuid, p_empresa_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id);
BEGIN
  IF v IS NULL OR p_cliente_id IS NULL OR NOT public.fn_cliente_da_empresa(v,p_cliente_id) THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('oferta_id',x->>'oferta_id','numero',x->>'numero','inicio',x->>'inicio','mensalidade',x->'mensalidade'))
    FROM jsonb_array_elements(public.fn_rescisao_contratacoes(v,p_cliente_id)) x
    WHERE nullif(x->>'oferta_id','') IS NOT NULL AND NOT coalesce((x->>'rescindido')::boolean,false)),'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.fn_oferta_contratos_cliente(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_oferta_contratos_cliente(uuid,uuid) TO authenticated;
COMMIT;
NOTIFY pgrst, 'reload schema';
