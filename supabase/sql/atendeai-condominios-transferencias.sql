-- =============================================================================
-- Condomínios: exclusão inteligente de unidade e transferência de moradores
-- Agendamentos: lidos de public.cond_reservas quando a tabela existir (módulo futuro
-- com colunas cond_unidade_id, usuario_id, espaco_nome, inicio, fim, status).
-- =============================================================================

-- Recalcula a ocupação pelos vínculos restantes
CREATE OR REPLACE FUNCTION public.cond_unidade_recalcular_ocupacao(p_unidade uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.cond_unidades u SET ocupacao = CASE
    WHEN EXISTS (SELECT 1 FROM public.cond_unidades_vinculos v WHERE v.cond_unidade_id = u.id AND v.papel = 'inquilino') THEN 'alugada'
    WHEN EXISTS (SELECT 1 FROM public.cond_unidades_vinculos v WHERE v.cond_unidade_id = u.id AND v.papel IN ('proprietario','preposto')) THEN 'propria'
    ELSE 'vazia' END
  WHERE u.id = p_unidade;
END $$;

-- Impacto: o que está ligado à unidade
CREATE OR REPLACE FUNCTION public.cond_unidade_impacto(p_unidade uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb; ag int := 0; lista jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.cond_pode_gerir_unidade(p_unidade) THEN RAISE EXCEPTION 'Sem permissão para esta unidade.'; END IF;
  IF to_regclass('public.cond_reservas') IS NOT NULL THEN
    EXECUTE $q$SELECT count(*)::int, coalesce(jsonb_agg(jsonb_build_object('espaco', r.espaco_nome, 'inicio', r.inicio, 'fim', r.fim,
              'titular', (SELECT nome FROM public.usuarios WHERE id = r.usuario_id)) ORDER BY r.inicio), '[]'::jsonb)
              FROM public.cond_reservas r WHERE r.cond_unidade_id = $1 AND r.inicio >= now() AND coalesce(r.status,'ativa') <> 'cancelada'$q$
      INTO ag, lista USING p_unidade;
  END IF;
  SELECT jsonb_build_object(
    'pessoas',    (SELECT count(*) FROM public.cond_unidades_vinculos WHERE cond_unidade_id = p_unidade),
    'veiculos',   (SELECT count(*) FROM public.cond_unidades_veiculos WHERE cond_unidade_id = p_unidade),
    'pets',       (SELECT count(*) FROM public.cond_unidades_pets WHERE cond_unidade_id = p_unidade),
    'contatos',   (SELECT count(*) FROM public.cond_unidades_contatos WHERE cond_unidade_id = p_unidade),
    'documentos', (SELECT count(*) FROM public.cond_unidades_documentos WHERE cond_unidade_id = p_unidade),
    'vagas',      (SELECT count(*) FROM public.cond_vagas WHERE cond_unidade_id = p_unidade),
    'agendamentos', ag, 'agendamentos_lista', lista) INTO r;
  RETURN r;
END $$;

-- Move itens da unidade (conforme opções) para o destino
CREATE OR REPLACE FUNCTION public.cond_unidade_mover_itens(p_origem uuid, p_destino uuid, p_opcoes jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF coalesce((p_opcoes->>'veiculos')::boolean, false) THEN UPDATE public.cond_unidades_veiculos SET cond_unidade_id = p_destino WHERE cond_unidade_id = p_origem; END IF;
  IF coalesce((p_opcoes->>'pets')::boolean, false) THEN UPDATE public.cond_unidades_pets SET cond_unidade_id = p_destino WHERE cond_unidade_id = p_origem; END IF;
  IF coalesce((p_opcoes->>'contatos')::boolean, false) THEN UPDATE public.cond_unidades_contatos SET cond_unidade_id = p_destino WHERE cond_unidade_id = p_origem; END IF;
  IF coalesce((p_opcoes->>'documentos')::boolean, false) THEN UPDATE public.cond_unidades_documentos SET cond_unidade_id = p_destino WHERE cond_unidade_id = p_origem; END IF;
  IF coalesce((p_opcoes->>'vagas')::boolean, false) THEN UPDATE public.cond_vagas SET cond_unidade_id = p_destino WHERE cond_unidade_id = p_origem; END IF;
  IF to_regclass('public.cond_reservas') IS NOT NULL THEN
    IF coalesce((p_opcoes->>'agendamentos')::boolean, false) THEN
      EXECUTE 'UPDATE public.cond_reservas SET cond_unidade_id = $2 WHERE cond_unidade_id = $1 AND inicio >= now()' USING p_origem, p_destino;
    END IF;
  END IF;
END $$;

-- Exclui a unidade: com destino = transfere antes; sem destino = cascata
CREATE OR REPLACE FUNCTION public.cond_unidade_excluir(p_unidade uuid, p_destino uuid DEFAULT NULL, p_opcoes jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.cond_pode_gerir_unidade(p_unidade) THEN RAISE EXCEPTION 'Sem permissão para esta unidade.'; END IF;
  IF p_destino IS NOT NULL THEN
    IF p_destino = p_unidade THEN RAISE EXCEPTION 'Escolha outra unidade de destino.'; END IF;
    IF NOT public.cond_pode_gerir_unidade(p_destino) THEN RAISE EXCEPTION 'Sem permissão na unidade de destino.'; END IF;
    -- Pessoas sempre vão juntas; se já existirem no destino, mantém o vínculo de lá
    DELETE FROM public.cond_unidades_vinculos o WHERE o.cond_unidade_id = p_unidade
      AND EXISTS (SELECT 1 FROM public.cond_unidades_vinculos d WHERE d.cond_unidade_id = p_destino AND d.usuario_id = o.usuario_id);
    UPDATE public.cond_unidades_vinculos SET cond_unidade_id = p_destino WHERE cond_unidade_id = p_unidade;
    PERFORM public.cond_unidade_mover_itens(p_unidade, p_destino, p_opcoes);
    PERFORM public.cond_unidade_recalcular_ocupacao(p_destino);
  END IF;
  IF to_regclass('public.cond_reservas') IS NOT NULL THEN
    EXECUTE 'UPDATE public.cond_reservas SET status = ''cancelada'' WHERE cond_unidade_id = $1 AND inicio >= now()' USING p_unidade;
  END IF;
  -- Usuários continuam em public.usuarios; só vínculos e itens da unidade saem (ON DELETE CASCADE)
  DELETE FROM public.cond_unidades WHERE id = p_unidade;
END $$;

-- Transfere um morador (vínculo) para outra unidade
CREATE OR REPLACE FUNCTION public.cond_morador_transferir(p_vinculo uuid, p_destino uuid, p_papel text DEFAULT NULL, p_opcoes jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v record;
BEGIN
  SELECT * INTO v FROM public.cond_unidades_vinculos WHERE id = p_vinculo;
  IF v IS NULL THEN RAISE EXCEPTION 'Vínculo não encontrado.'; END IF;
  IF v.cond_unidade_id = p_destino THEN RAISE EXCEPTION 'A pessoa já está nesta unidade.'; END IF;
  IF NOT public.cond_pode_gerir_unidade(v.cond_unidade_id) OR NOT public.cond_pode_gerir_unidade(p_destino) THEN
    RAISE EXCEPTION 'Sem permissão nas unidades envolvidas.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.cond_unidades_vinculos WHERE cond_unidade_id = p_destino AND usuario_id = v.usuario_id) THEN
    DELETE FROM public.cond_unidades_vinculos WHERE id = p_vinculo;
  ELSE
    UPDATE public.cond_unidades_vinculos SET cond_unidade_id = p_destino, papel = coalesce(nullif(p_papel, ''), papel) WHERE id = p_vinculo;
  END IF;
  PERFORM public.cond_unidade_mover_itens(v.cond_unidade_id, p_destino, p_opcoes);
  IF to_regclass('public.cond_reservas') IS NOT NULL AND coalesce((p_opcoes->>'agendamentos_pessoa')::boolean, false) THEN
    EXECUTE 'UPDATE public.cond_reservas SET cond_unidade_id = $3 WHERE cond_unidade_id = $1 AND usuario_id = $2 AND inicio >= now()'
      USING v.cond_unidade_id, v.usuario_id, p_destino;
  END IF;
  PERFORM public.cond_unidade_recalcular_ocupacao(v.cond_unidade_id);
  PERFORM public.cond_unidade_recalcular_ocupacao(p_destino);
END $$;

REVOKE ALL ON FUNCTION public.cond_unidade_mover_itens(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cond_unidade_recalcular_ocupacao(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cond_unidade_impacto(uuid), public.cond_unidade_excluir(uuid, uuid, jsonb),
  public.cond_morador_transferir(uuid, uuid, text, jsonb), public.cond_unidade_recalcular_ocupacao(uuid) TO authenticated;
