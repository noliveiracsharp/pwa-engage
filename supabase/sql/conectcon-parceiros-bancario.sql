-- Dados bancários e Pix de fornecedores (folha via Pix, prestadores e reembolsos).
-- Rode no SQL Editor do banco próprio. Requer public.fin_rpc_empresa (conectcon-financeiro-procedures-seguranca.sql).
-- Guardado por empresa: o cadastro em empresas é único no sistema e não carrega dado bancário.
-- Regras de formato espelhadas em src/lib/dados-bancarios.ts (testado). Pode rodar mais de uma vez.

CREATE TABLE IF NOT EXISTS public.parceiros_bancarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  parceiro_id uuid NOT NULL,
  pix_tipo text CHECK (pix_tipo IN ('cpf','cnpj','email','telefone','aleatoria')),
  pix_chave text,
  banco_codigo text,
  banco_nome text,
  agencia text,
  conta text,
  conta_tipo text CHECK (conta_tipo IN ('corrente','poupanca','pagamento','salario')),
  favorecido_nome text,
  favorecido_documento text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  UNIQUE (empresa_id, parceiro_id)
);
ALTER TABLE public.parceiros_bancarios ENABLE ROW LEVEL SECURITY;
-- Sem políticas diretas: toda leitura/gravação passa pelas procedures abaixo.
REVOKE ALL ON TABLE public.parceiros_bancarios FROM PUBLIC, anon, authenticated;

-- Um fornecedor (cadastro de Clientes e Fornecedores).
CREATE OR REPLACE FUNCTION public.fn_parceiro_bancario(p_parceiro_id uuid, p_empresa_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id);
BEGIN
  IF v IS NULL OR p_parceiro_id IS NULL THEN RETURN NULL; END IF;
  RETURN (SELECT jsonb_build_object('pix_tipo', b.pix_tipo, 'pix_chave', b.pix_chave, 'banco_codigo', b.banco_codigo,
      'banco_nome', b.banco_nome, 'agencia', b.agencia, 'conta', b.conta, 'conta_tipo', b.conta_tipo,
      'favorecido_nome', b.favorecido_nome, 'favorecido_documento', b.favorecido_documento)
    FROM public.parceiros_bancarios b WHERE b.empresa_id = v AND b.parceiro_id = p_parceiro_id);
END $$;

-- Todos os fornecedores da empresa com Pix ou conta (Contas a Pagar: copiar a chave ao pagar).
CREATE OR REPLACE FUNCTION public.fn_parceiros_bancarios(p_empresa_id uuid DEFAULT NULL)
RETURNS TABLE (parceiro_id uuid, pix_tipo text, pix_chave text, banco_codigo text, banco_nome text, agencia text,
  conta text, conta_tipo text, favorecido_nome text, favorecido_documento text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT b.parceiro_id, b.pix_tipo, b.pix_chave, b.banco_codigo, b.banco_nome, b.agencia, b.conta, b.conta_tipo,
         b.favorecido_nome, b.favorecido_documento
  FROM public.parceiros_bancarios b
  WHERE b.empresa_id = public.fin_rpc_empresa(p_empresa_id)
  ORDER BY b.parceiro_id;
$$;

-- Grava (ou apaga, quando tudo vem em branco) os dados bancários do fornecedor na empresa em contexto.
CREATE OR REPLACE FUNCTION public.fn_parceiro_bancario_salvar(p_parceiro_id uuid, p_dados jsonb, p_empresa_id uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v uuid := public.fin_rpc_empresa(p_empresa_id);
  t text := NULLIF(btrim(COALESCE(p_dados->>'pix_tipo','')), '');
  k text := NULLIF(btrim(COALESCE(p_dados->>'pix_chave','')), '');
  bc text := NULLIF(btrim(COALESCE(p_dados->>'banco_codigo','')), '');
  bn text := NULLIF(left(btrim(COALESCE(p_dados->>'banco_nome','')), 80), '');
  ag text := NULLIF(left(btrim(COALESCE(p_dados->>'agencia','')), 20), '');
  ct text := NULLIF(left(btrim(COALESCE(p_dados->>'conta','')), 30), '');
  tc text := NULLIF(btrim(COALESCE(p_dados->>'conta_tipo','')), '');
  fn text := NULLIF(left(btrim(COALESCE(p_dados->>'favorecido_nome','')), 120), '');
  fd text := NULLIF(regexp_replace(COALESCE(p_dados->>'favorecido_documento',''), '\D', '', 'g'), '');
BEGIN
  IF v IS NULL THEN RAISE EXCEPTION 'Sem permissão para esta empresa.'; END IF;
  IF p_parceiro_id IS NULL OR NOT (
       EXISTS (SELECT 1 FROM public.parceiros p WHERE p.id = p_parceiro_id AND p.empresa_id = v)
    OR EXISTS (SELECT 1 FROM public.financeiro_titulos f WHERE f.empresa_id = v AND f.parceiro_id = p_parceiro_id))
  THEN RAISE EXCEPTION 'Sem permissão para este fornecedor.'; END IF;

  IF k IS NULL THEN t := NULL;
  ELSIF t IS NULL THEN RAISE EXCEPTION 'Escolha o tipo da chave Pix.';
  ELSIF t NOT IN ('cpf','cnpj','email','telefone','aleatoria') THEN RAISE EXCEPTION 'Tipo de chave Pix inválido.';
  ELSIF (t = 'cpf' AND k !~ '^\d{11}$') OR (t = 'cnpj' AND k !~ '^[0-9A-Za-z]{14}$')
     OR (t = 'telefone' AND k !~ '^\+55\d{10,11}$') OR (t = 'email' AND (k !~ '^\S+@\S+\.\S+$' OR length(k) > 77))
     OR (t = 'aleatoria' AND k !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
  THEN RAISE EXCEPTION 'Chave Pix não combina com o tipo escolhido.';
  END IF;

  IF ag IS NULL AND ct IS NULL THEN bc := NULL; bn := NULL; tc := NULL;
  ELSIF bc IS NULL OR ag IS NULL OR ct IS NULL THEN RAISE EXCEPTION 'Informe banco, agência e conta, ou deixe os três em branco.';
  END IF;
  IF tc IS NOT NULL AND tc NOT IN ('corrente','poupanca','pagamento','salario') THEN RAISE EXCEPTION 'Tipo de conta inválido.'; END IF;
  IF fd IS NOT NULL AND length(fd) NOT IN (11, 14) THEN RAISE EXCEPTION 'CPF/CNPJ do favorecido inválido.'; END IF;

  IF k IS NULL AND ct IS NULL AND fn IS NULL AND fd IS NULL THEN
    DELETE FROM public.parceiros_bancarios b WHERE b.empresa_id = v AND b.parceiro_id = p_parceiro_id;
    RETURN;
  END IF;

  INSERT INTO public.parceiros_bancarios AS b (empresa_id, parceiro_id, pix_tipo, pix_chave, banco_codigo, banco_nome,
    agencia, conta, conta_tipo, favorecido_nome, favorecido_documento, updated_by)
  VALUES (v, p_parceiro_id, t, k, bc, bn, ag, ct, tc, fn, fd, auth.uid())
  ON CONFLICT (empresa_id, parceiro_id) DO UPDATE SET pix_tipo = EXCLUDED.pix_tipo, pix_chave = EXCLUDED.pix_chave,
    banco_codigo = EXCLUDED.banco_codigo, banco_nome = EXCLUDED.banco_nome, agencia = EXCLUDED.agencia,
    conta = EXCLUDED.conta, conta_tipo = EXCLUDED.conta_tipo, favorecido_nome = EXCLUDED.favorecido_nome,
    favorecido_documento = EXCLUDED.favorecido_documento, updated_at = now(), updated_by = auth.uid();
END $$;

REVOKE ALL ON FUNCTION public.fn_parceiro_bancario(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_parceiros_bancarios(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_parceiro_bancario_salvar(uuid, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_parceiro_bancario(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_parceiros_bancarios(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_parceiro_bancario_salvar(uuid, jsonb, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
