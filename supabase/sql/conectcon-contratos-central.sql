-- Central de contratos do cliente: itens e PDF de cada contratação, e contratos anteriores ao sistema na Carteira.
-- Execute inteiro no banco próprio, depois dos scripts de rescisão (conectcon-rescisao-contratual.sql e
-- conectcon-rescisao-contratacoes.sql). Reaplicável; não altera títulos, Ofertas nem contratos já salvos.
BEGIN;

-- 1) Serviços recorrentes de um contrato anterior ao sistema (um contrato desses por cliente e empresa).
CREATE TABLE IF NOT EXISTS public.clientes_contratos_itens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  cliente_id uuid NOT NULL,
  item_id uuid NOT NULL,
  valor numeric(14,2) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (empresa_id, cliente_id, item_id)
);
ALTER TABLE public.clientes_contratos_itens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.clientes_contratos_itens FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.clientes_contratos_itens TO service_role;
CREATE INDEX IF NOT EXISTS clientes_contratos_itens_cliente_idx ON public.clientes_contratos_itens (cliente_id, empresa_id);

-- 2) PDF do contrato assinado. chave = 'legado' (contrato anterior ao sistema) ou o id da Oferta.
CREATE TABLE IF NOT EXISTS public.clientes_contratos_arquivos (
  empresa_id uuid NOT NULL,
  cliente_id uuid NOT NULL,
  chave text NOT NULL,
  path text NOT NULL,
  nome text,
  tamanho bigint,
  enviado_por uuid,
  enviado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (empresa_id, cliente_id, chave)
);
ALTER TABLE public.clientes_contratos_arquivos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.clientes_contratos_arquivos FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.clientes_contratos_arquivos TO service_role;

-- Empresa autorizada e cliente dessa empresa; qualquer falha nega o acesso.
CREATE OR REPLACE FUNCTION public._contrato_escopo(p_cliente uuid, p_empresa uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa);
BEGIN
  IF v IS NULL OR p_cliente IS NULL OR NOT public.fn_cliente_da_empresa(v, p_cliente) THEN
    RAISE EXCEPTION 'Sem permissão para este cliente.' USING ERRCODE = '42501';
  END IF;
  RETURN v;
END $$;
REVOKE ALL ON FUNCTION public._contrato_escopo(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Caminho do arquivo: <empresa>/<cliente>/<arquivo>.pdf — só quem acessa o cliente lê ou envia.
CREATE OR REPLACE FUNCTION public.fn_contrato_arquivo_acesso(p_nome text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE p text[] := string_to_array(coalesce(p_nome, ''), '/'); v_emp uuid; v_cli uuid;
BEGIN
  IF coalesce(array_length(p, 1), 0) <> 3 THEN RETURN false; END IF;
  v_emp := p[1]::uuid; v_cli := p[2]::uuid;
  RETURN coalesce(public.fin_rpc_empresa(v_emp) = v_emp AND public.fn_cliente_da_empresa(v_emp, v_cli), false);
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.fn_contrato_arquivo_acesso(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_contrato_arquivo_acesso(text) TO authenticated;

-- Pasta privada dos contratos (somente PDF, até 20 MB).
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN RETURN; END IF;
  EXECUTE $q$INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
             VALUES ('contratos-clientes', 'contratos-clientes', false, 20971520, ARRAY['application/pdf'])
             ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 20971520, allowed_mime_types = ARRAY['application/pdf']$q$;
  EXECUTE 'DROP POLICY IF EXISTS contratos_clientes_ler ON storage.objects';
  EXECUTE 'DROP POLICY IF EXISTS contratos_clientes_enviar ON storage.objects';
  EXECUTE 'DROP POLICY IF EXISTS contratos_clientes_apagar ON storage.objects';
  EXECUTE $q$CREATE POLICY contratos_clientes_ler ON storage.objects FOR SELECT TO authenticated
             USING (bucket_id = 'contratos-clientes' AND public.fn_contrato_arquivo_acesso(name))$q$;
  EXECUTE $q$CREATE POLICY contratos_clientes_enviar ON storage.objects FOR INSERT TO authenticated
             WITH CHECK (bucket_id = 'contratos-clientes' AND public.fn_contrato_arquivo_acesso(name))$q$;
  EXECUTE $q$CREATE POLICY contratos_clientes_apagar ON storage.objects FOR DELETE TO authenticated
             USING (bucket_id = 'contratos-clientes' AND public.fn_contrato_arquivo_acesso(name))$q$;
END $$;

-- 3) Leitura da central: itens e PDF de cada contratação e o catálogo de serviços recorrentes da empresa.
CREATE OR REPLACE FUNCTION public.fn_contratos_central(p_cliente_id uuid, p_empresa_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public._contrato_escopo(p_cliente_id, p_empresa_id); v_itens jsonb;
BEGIN
  SELECT coalesce(jsonb_object_agg(q.chave, q.itens), '{}'::jsonb) INTO v_itens FROM (
    SELECT o.id::text AS chave, jsonb_agg(jsonb_build_object(
             'item_id', oi.item_id,
             'descricao', coalesce(nullif(to_jsonb(oi) ->> 'descricao', ''), i.descricao, 'Item'),
             'quantidade', coalesce(nullif(to_jsonb(oi) ->> 'quantidade', '')::numeric, 1),
             'valor', coalesce(nullif(to_jsonb(oi) ->> 'total_linha', '')::numeric, nullif(to_jsonb(oi) ->> 'total', '')::numeric, 0),
             'recorrente', coalesce(to_jsonb(oi) ->> 'natureza', '') = 'recorrente')
           ORDER BY (coalesce(to_jsonb(oi) ->> 'natureza', '') = 'recorrente') DESC,
                    coalesce(nullif(to_jsonb(oi) ->> 'descricao', ''), i.descricao)) AS itens
      FROM public.orcamentos o
      JOIN public.orcamento_itens oi ON oi.orcamento_id = o.id
      LEFT JOIN public.itens i ON i.id = oi.item_id
     WHERE o.empresa_id = v AND o.parceiro_id = p_cliente_id
     GROUP BY o.id
    UNION ALL
    SELECT 'legado', jsonb_agg(jsonb_build_object('item_id', ci.item_id, 'descricao', coalesce(i.descricao, 'Item'),
             'quantidade', 1, 'valor', ci.valor, 'recorrente', true) ORDER BY i.descricao)
      FROM public.clientes_contratos_itens ci
      LEFT JOIN public.itens i ON i.id = ci.item_id
     WHERE ci.empresa_id = v AND ci.cliente_id = p_cliente_id
    HAVING count(*) > 0
  ) q;
  RETURN jsonb_build_object(
    'empresa_id', v,
    'itens', v_itens,
    'arquivos', coalesce((SELECT jsonb_object_agg(a.chave, jsonb_build_object('path', a.path, 'nome', a.nome, 'enviado_em', a.enviado_em))
                            FROM public.clientes_contratos_arquivos a WHERE a.empresa_id = v AND a.cliente_id = p_cliente_id), '{}'::jsonb),
    'catalogo', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'descricao', i.descricao,
                                   'valor', coalesce(nullif(to_jsonb(i) ->> 'preco_venda', '')::numeric, 0)) ORDER BY i.descricao)
                            FROM public.itens i
                           WHERE i.empresa_id = v AND i.tipo = 'Serviço Recorrente'
                             AND coalesce(to_jsonb(i) ->> 'status', 'true') <> 'false'), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.fn_contratos_central(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_contratos_central(uuid, uuid) TO authenticated;

-- 4) Contrato anterior ao sistema com os serviços: grava cabeçalho e itens juntos; a mensalidade é a soma dos itens.
CREATE OR REPLACE FUNCTION public.fn_contrato_legado_salvar(p_cliente_id uuid, p_dados jsonb, p_itens jsonb, p_empresa_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public._contrato_escopo(p_cliente_id, p_empresa_id);
        v_itens jsonb := coalesce(p_itens, '[]'::jsonb); v_total numeric; v_n int; v_ini date; v_vig int;
BEGIN
  IF jsonb_typeof(v_itens) <> 'array' OR jsonb_array_length(v_itens) = 0 THEN
    RAISE EXCEPTION 'Informe ao menos um serviço recorrente do contrato.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_itens) x
              WHERE nullif(x ->> 'item_id', '') IS NULL OR coalesce(nullif(x ->> 'valor', '')::numeric, 0) <= 0) THEN
    RAISE EXCEPTION 'Cada serviço precisa de um item e de um valor mensal maior que zero.' USING ERRCODE = '22023';
  END IF;
  SELECT count(DISTINCT x ->> 'item_id'), sum((x ->> 'valor')::numeric) INTO v_n, v_total FROM jsonb_array_elements(v_itens) x;
  IF v_n <> jsonb_array_length(v_itens) THEN
    RAISE EXCEPTION 'O mesmo serviço aparece mais de uma vez no contrato.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_itens) x
              WHERE NOT EXISTS (SELECT 1 FROM public.itens i WHERE i.id = (x ->> 'item_id')::uuid
                                   AND i.empresa_id = v AND i.tipo = 'Serviço Recorrente')) THEN
    RAISE EXCEPTION 'Um dos serviços não é um serviço recorrente desta empresa.' USING ERRCODE = '22023';
  END IF;
  v_ini := nullif(p_dados ->> 'inicio', '')::date;
  v_vig := nullif(p_dados ->> 'vigencia_meses', '')::int;
  IF v_ini IS NULL THEN RAISE EXCEPTION 'Informe a data de início do contrato.' USING ERRCODE = '22023'; END IF;
  IF v_vig IS NOT NULL AND v_vig <= 0 THEN RAISE EXCEPTION 'A vigência deve ser maior que zero ou ficar vazia.' USING ERRCODE = '22023'; END IF;

  -- O número de uma Oferta do sistema identifica aquela Oferta: usá-lo aqui esconderia este contrato da lista.
  IF EXISTS (SELECT 1 FROM public.orcamentos o WHERE o.empresa_id = v AND o.parceiro_id = p_cliente_id
              AND ltrim(o.numero, '#') = ltrim(btrim(coalesce(p_dados ->> 'numero', '')), '#')) THEN
    RAISE EXCEPTION 'Este número já é de uma Oferta deste cliente. Use o número do contrato assinado fora do sistema.' USING ERRCODE = '22023';
  END IF;
  -- Condições salvas pelo fluxo antigo com o número de uma Oferta continuam valendo para aquela Oferta.
  INSERT INTO public.clientes_contratos_ofertas (empresa_id, cliente_id, oferta_id, numero, inicio, vigencia_meses, taxa_ativacao, aviso_dias, mensalidade, updated_by)
  SELECT v, p_cliente_id, o.id, c.numero, c.inicio, c.vigencia_meses, c.taxa_ativacao, c.aviso_dias, c.mensalidade, c.updated_by
    FROM public.clientes_contratos c
    JOIN public.orcamentos o ON o.empresa_id = v AND o.parceiro_id = p_cliente_id AND ltrim(o.numero, '#') = ltrim(c.numero, '#')
         AND coalesce(nullif(to_jsonb(o) ->> 'total_recorrente', '')::numeric, 0) > 0
   WHERE c.empresa_id = v AND c.cliente_id = p_cliente_id
  ON CONFLICT (empresa_id, cliente_id, oferta_id) DO NOTHING;

  INSERT INTO public.clientes_contratos AS c (empresa_id, cliente_id, numero, inicio, vigencia_meses, taxa_ativacao, aviso_dias, mensalidade, updated_by)
  VALUES (v, p_cliente_id, nullif(btrim(p_dados ->> 'numero'), ''), v_ini, v_vig,
          greatest(coalesce(nullif(p_dados ->> 'taxa_ativacao', '')::numeric, 0), 0),
          coalesce(nullif(p_dados ->> 'aviso_dias', '')::int, 30), round(v_total, 2), auth.uid())
  ON CONFLICT (empresa_id, cliente_id) DO UPDATE SET numero = excluded.numero, inicio = excluded.inicio,
     vigencia_meses = excluded.vigencia_meses, taxa_ativacao = excluded.taxa_ativacao, aviso_dias = excluded.aviso_dias,
     mensalidade = excluded.mensalidade, updated_at = now(), updated_by = auth.uid();

  DELETE FROM public.clientes_contratos_itens WHERE empresa_id = v AND cliente_id = p_cliente_id;
  INSERT INTO public.clientes_contratos_itens (empresa_id, cliente_id, item_id, valor, created_by)
  SELECT v, p_cliente_id, (x ->> 'item_id')::uuid, round((x ->> 'valor')::numeric, 2), auth.uid() FROM jsonb_array_elements(v_itens) x;
  RETURN jsonb_build_object('mensalidade', round(v_total, 2), 'itens', v_n);
END $$;
REVOKE ALL ON FUNCTION public.fn_contrato_legado_salvar(uuid, jsonb, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_contrato_legado_salvar(uuid, jsonb, jsonb, uuid) TO authenticated;

-- 5) PDF do contrato: registra o arquivo enviado e devolve o anterior, para a tela apagá-lo da pasta.
CREATE OR REPLACE FUNCTION public.fn_contrato_arquivo_salvar(p_cliente_id uuid, p_chave text, p_path text, p_nome text, p_tamanho bigint, p_empresa_id uuid DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public._contrato_escopo(p_cliente_id, p_empresa_id); v_antigo text;
BEGIN
  IF p_chave = 'legado' THEN
    IF NOT EXISTS (SELECT 1 FROM public.clientes_contratos c WHERE c.empresa_id = v AND c.cliente_id = p_cliente_id) THEN
      RAISE EXCEPTION 'Salve o contrato antes de anexar o PDF.' USING ERRCODE = '22023';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM public.orcamentos o WHERE o.id::text = p_chave AND o.empresa_id = v AND o.parceiro_id = p_cliente_id) THEN
    RAISE EXCEPTION 'Contratação não encontrada para este cliente.' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_path, '') NOT LIKE v::text || '/' || p_cliente_id::text || '/%' OR lower(p_path) NOT LIKE '%.pdf'
     OR position('/' IN substr(p_path, length(v::text || '/' || p_cliente_id::text || '/') + 1)) > 0 THEN
    RAISE EXCEPTION 'Arquivo inválido para este contrato.' USING ERRCODE = '22023';
  END IF;
  SELECT a.path INTO v_antigo FROM public.clientes_contratos_arquivos a WHERE a.empresa_id = v AND a.cliente_id = p_cliente_id AND a.chave = p_chave;
  INSERT INTO public.clientes_contratos_arquivos (empresa_id, cliente_id, chave, path, nome, tamanho, enviado_por)
  VALUES (v, p_cliente_id, p_chave, p_path, left(nullif(btrim(p_nome), ''), 200), p_tamanho, auth.uid())
  ON CONFLICT (empresa_id, cliente_id, chave) DO UPDATE SET path = excluded.path, nome = excluded.nome, tamanho = excluded.tamanho,
     enviado_por = auth.uid(), enviado_em = now();
  RETURN CASE WHEN v_antigo IS DISTINCT FROM p_path THEN v_antigo END;
END $$;
REVOKE ALL ON FUNCTION public.fn_contrato_arquivo_salvar(uuid, text, text, text, bigint, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_contrato_arquivo_salvar(uuid, text, text, text, bigint, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_contrato_arquivo_remover(p_cliente_id uuid, p_chave text, p_empresa_id uuid DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public._contrato_escopo(p_cliente_id, p_empresa_id); v_path text;
BEGIN
  DELETE FROM public.clientes_contratos_arquivos a WHERE a.empresa_id = v AND a.cliente_id = p_cliente_id AND a.chave = p_chave RETURNING a.path INTO v_path;
  RETURN v_path;
END $$;
REVOKE ALL ON FUNCTION public.fn_contrato_arquivo_remover(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_contrato_arquivo_remover(uuid, text, uuid) TO authenticated;

-- 6) Painel da Carteira: além das Ofertas ganhas, conta os serviços do contrato anterior ao sistema (não rescindido).
DO $$
BEGIN
  IF to_regclass('public.itens_carteira') IS NULL THEN RETURN; END IF;
  EXECUTE $f$
CREATE OR REPLACE FUNCTION public._carteira_ativos(p_cliente uuid, p_fornecedores uuid[])
RETURNS TABLE (item_id uuid, numero text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $body$
#variable_conflict use_column
BEGIN
  IF to_regclass('public.clientes_contratos_itens') IS NOT NULL THEN
    BEGIN
      RETURN QUERY EXECUTE
        'SELECT ci.item_id, coalesce(nullif(c.numero, ''''), ''Contrato anterior'')::text
           FROM public.clientes_contratos_itens ci
           JOIN public.clientes_contratos c ON c.empresa_id = ci.empresa_id AND c.cliente_id = ci.cliente_id
           JOIN public.itens_carteira k ON k.item_id = ci.item_id
          WHERE ci.cliente_id = $1 AND ci.empresa_id = ANY ($2)
            AND NOT EXISTS (SELECT 1 FROM public.orcamentos o JOIN public.orcamento_itens oi ON oi.orcamento_id = o.id
                             WHERE o.parceiro_id = $1 AND o.empresa_id = ANY ($2) AND oi.item_id = ci.item_id
                               AND public._carteira_oferta_ganha(o) AND NOT public._carteira_rescindida(o.id))
            AND NOT EXISTS (SELECT 1 FROM public.contratos_rescisoes r
                             WHERE r.empresa_id = ci.empresa_id AND r.cliente_id = ci.cliente_id
                               AND r.oferta_id IS NULL AND r.status = ''efetivado'')'
        USING p_cliente, p_fornecedores;
    EXCEPTION WHEN undefined_table OR undefined_column THEN NULL;
    END;
  END IF;
  RETURN QUERY
  SELECT oi.item_id, max(o.numero)::text
    FROM public.orcamentos o
    JOIN public.orcamento_itens oi ON oi.orcamento_id = o.id
    JOIN public.itens_carteira c ON c.item_id = oi.item_id
   WHERE o.parceiro_id = p_cliente
     AND o.empresa_id = ANY (p_fornecedores)
     AND public._carteira_oferta_ganha(o)
     AND NOT public._carteira_rescindida(o.id)
   GROUP BY oi.item_id;
END $body$;
  $f$;
  EXECUTE 'REVOKE ALL ON FUNCTION public._carteira_ativos(uuid, uuid[]) FROM PUBLIC, anon, authenticated';
END $$;

COMMIT;
NOTIFY pgrst, 'reload schema';
