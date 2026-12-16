-- Execute no SQL Editor do banco próprio. Não altera títulos antigos nem políticas existentes.
-- Novas séries manuais usam um UUID compartilhado em origem_id, sem nova coluna.
BEGIN;
CREATE OR REPLACE FUNCTION public.editar_serie_financeira(p_atual uuid, p_escopo text, p_alteracoes jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
DECLARE
  atual public.financeiro_titulos;
  destino public.financeiro_titulos;
  alteracao jsonb;
  valores jsonb;
  coluna text;
  atribuicoes text;
  afetados integer;
  total integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sessão obrigatória'; END IF;
  IF p_escopo NOT IN ('atual', 'nao_vencidos', 'abertos', 'todos') THEN RAISE EXCEPTION 'Alcance inválido'; END IF;
  IF jsonb_typeof(p_alteracoes) <> 'array' OR jsonb_array_length(p_alteracoes) = 0 THEN RAISE EXCEPTION 'Alterações inválidas'; END IF;
  SELECT * INTO atual FROM public.financeiro_titulos WHERE id = p_atual FOR UPDATE;
  IF NOT FOUND OR atual.origem_tipo <> 'manual' OR atual.origem_id IS NULL THEN RAISE EXCEPTION 'Série não disponível'; END IF;
  -- Lock em ordem estável; RLS e triggers de permissões continuam valendo.
  PERFORM id FROM public.financeiro_titulos
    WHERE empresa_id = atual.empresa_id AND tipo = atual.tipo AND origem_tipo = 'manual' AND origem_id = atual.origem_id
    ORDER BY id FOR UPDATE;
  FOR alteracao IN SELECT value FROM jsonb_array_elements(p_alteracoes) LOOP
    SELECT * INTO destino FROM public.financeiro_titulos WHERE id = (alteracao->>'id')::uuid;
    IF NOT FOUND OR destino.empresa_id IS DISTINCT FROM atual.empresa_id OR destino.tipo <> atual.tipo
      OR destino.origem_tipo <> 'manual' OR destino.origem_id IS DISTINCT FROM atual.origem_id THEN
      RAISE EXCEPTION 'Lançamento fora da série';
    END IF;
    IF destino.id <> atual.id THEN
      IF p_escopo = 'atual' THEN RAISE EXCEPTION 'Alcance incompatível'; END IF;
      IF p_escopo IN ('abertos', 'nao_vencidos') AND
        (destino.status <> 'aberto' OR destino.pago_em IS NOT NULL OR coalesce(destino.valor_pago, 0) <> 0) THEN
        RAISE EXCEPTION 'A série mudou ou possui baixas. Atualize a lista e tente novamente.';
      END IF;
      IF p_escopo = 'nao_vencidos' AND destino.vencimento < (now() AT TIME ZONE 'America/Sao_Paulo')::date THEN
        RAISE EXCEPTION 'O lançamento já venceu. Atualize a lista.';
      END IF;
    END IF;
    valores := alteracao->'valores';
    IF jsonb_typeof(valores) <> 'object' THEN RAISE EXCEPTION 'Campos inválidos'; END IF;
    atribuicoes := '';
    FOR coluna IN SELECT jsonb_object_keys(valores) LOOP
      IF coluna NOT IN ('descricao','categoria','parceiro_id','vencimento','valor','observacao','status',
        'data_competencia','centro_custo_id','codigo_referencia','conta_bancaria_id','nsu','forma_pagamento') THEN
        RAISE EXCEPTION 'Campo não permitido: %', coluna;
      END IF;
      IF coluna = 'status' AND destino.status = 'pago' THEN RAISE EXCEPTION 'Use estorno para alterar uma baixa'; END IF;
      atribuicoes := atribuicoes || CASE WHEN atribuicoes = '' THEN '' ELSE ', ' END || format('%I = r.%I', coluna, coluna);
    END LOOP;
    IF atribuicoes <> '' THEN
      EXECUTE format('UPDATE public.financeiro_titulos AS t SET %s FROM jsonb_populate_record(NULL::public.financeiro_titulos, $1) AS r WHERE t.id = $2', atribuicoes)
        USING valores, destino.id;
      GET DIAGNOSTICS afetados = ROW_COUNT;
      IF afetados <> 1 THEN RAISE EXCEPTION 'Sem permissão para alterar um lançamento da série'; END IF;
      total := total + afetados;
    END IF;
  END LOOP;
  RETURN total;
END;
$$;
REVOKE ALL ON FUNCTION public.editar_serie_financeira(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.editar_serie_financeira(uuid, text, jsonb) TO authenticated;
COMMIT;