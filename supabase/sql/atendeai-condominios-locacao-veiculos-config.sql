-- =====================================================================
-- Condomínios: exclusão de bloco com transferência, ciclo de locação,
-- veículos ativos com limite e configurações do condomínio.
-- Rode no SQL Editor do Supabase. Pode rodar mais de uma vez.
-- =====================================================================

-- 1) Arquivamento (locação) em vínculos e veículos
ALTER TABLE public.cond_unidades_vinculos ADD COLUMN IF NOT EXISTS arquivado boolean NOT NULL DEFAULT false;
ALTER TABLE public.cond_unidades_vinculos ADD COLUMN IF NOT EXISTS arquivado_em timestamptz;
ALTER TABLE public.cond_unidades_veiculos ADD COLUMN IF NOT EXISTS arquivado boolean NOT NULL DEFAULT false;

-- 2) Configurações do condomínio
ALTER TABLE public.cond_config ADD COLUMN IF NOT EXISTS limite_veiculos_ativos integer CHECK (limite_veiculos_ativos IS NULL OR limite_veiculos_ativos >= 0);
ALTER TABLE public.cond_config ADD COLUMN IF NOT EXISTS morador_escolhe_veiculo boolean NOT NULL DEFAULT true;
ALTER TABLE public.cond_config ADD COLUMN IF NOT EXISTS aprovacao_reserva boolean NOT NULL DEFAULT false;
ALTER TABLE public.cond_config ADD COLUMN IF NOT EXISTS horario_correspondencia text;
ALTER TABLE public.cond_config ADD COLUMN IF NOT EXISTS dados_wifi text;
ALTER TABLE public.cond_config ADD COLUMN IF NOT EXISTS texto_lgpd text;

-- 3) Ocupação ignora cadastros arquivados
CREATE OR REPLACE FUNCTION public.cond_unidade_recalcular_ocupacao(p_unidade uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.cond_unidades u SET ocupacao = CASE
    WHEN EXISTS (SELECT 1 FROM public.cond_unidades_vinculos v WHERE v.cond_unidade_id = u.id AND v.papel = 'inquilino' AND NOT v.arquivado) THEN 'alugada'
    WHEN EXISTS (SELECT 1 FROM public.cond_unidades_vinculos v WHERE v.cond_unidade_id = u.id AND v.papel IN ('proprietario','preposto') AND NOT v.arquivado) THEN 'propria'
    ELSE 'vazia' END
  WHERE u.id = p_unidade;
END $$;

-- 4) Limite de veículos ativos (cadastro livre; só os ativos contam)
CREATE OR REPLACE FUNCTION public.cond_veiculos_limite() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_lim int; v_qtd int;
BEGIN
  IF NOT NEW.status OR NEW.arquivado THEN RETURN NEW; END IF;
  SELECT c.limite_veiculos_ativos INTO v_lim
    FROM public.cond_unidades u JOIN public.cond_config c ON c.condominio_id = u.condominio_id
   WHERE u.id = NEW.cond_unidade_id;
  IF v_lim IS NULL THEN RETURN NEW; END IF;
  SELECT count(*) INTO v_qtd FROM public.cond_unidades_veiculos
   WHERE cond_unidade_id = NEW.cond_unidade_id AND status AND NOT arquivado AND id <> NEW.id;
  IF v_qtd >= v_lim THEN
    RAISE EXCEPTION 'Limite de % veículo(s) ativo(s) atingido. Desative outro veículo para liberar este.', v_lim;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cond_veiculos_limite_trg ON public.cond_unidades_veiculos;
CREATE TRIGGER cond_veiculos_limite_trg BEFORE INSERT OR UPDATE OF status, arquivado ON public.cond_unidades_veiculos
  FOR EACH ROW EXECUTE FUNCTION public.cond_veiculos_limite();

-- 5) Ciclo de locação: iniciar guarda o lado do proprietário; encerrar devolve
CREATE OR REPLACE FUNCTION public.cond_unidade_locacao(p_unidade uuid, p_acao text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_sai text; v_volta text;
BEGIN
  IF NOT public.cond_pode_gerir_unidade(p_unidade) THEN RAISE EXCEPTION 'Sem permissão para esta unidade.'; END IF;
  IF p_acao NOT IN ('iniciar','encerrar') THEN RAISE EXCEPTION 'Ação inválida'; END IF;
  v_sai   := CASE WHEN p_acao = 'iniciar' THEN 'proprietario' ELSE 'inquilino' END;
  v_volta := CASE WHEN p_acao = 'iniciar' THEN 'inquilino' ELSE 'proprietario' END;

  -- Lado que sai: família, visitantes e prestadores ficam guardados (não apagados).
  -- O proprietário continua como titular/responsável, só deixa de residir.
  UPDATE public.cond_unidades_vinculos SET
    arquivado = CASE WHEN papel IN ('proprietario','preposto') THEN false ELSE true END,
    arquivado_em = CASE WHEN papel IN ('proprietario','preposto') THEN arquivado_em ELSE now() END,
    is_residente = CASE WHEN papel IN ('proprietario','preposto') THEN false ELSE is_residente END,
    data_fim = CASE WHEN p_acao = 'encerrar' THEN CURRENT_DATE ELSE data_fim END
  WHERE cond_unidade_id = p_unidade AND coalesce(lado,'proprietario') = v_sai AND NOT arquivado;
  -- No encerramento, o inquilino também é arquivado
  IF p_acao = 'encerrar' THEN
    UPDATE public.cond_unidades_vinculos SET arquivado = true, arquivado_em = now()
     WHERE cond_unidade_id = p_unidade AND papel = 'inquilino' AND NOT arquivado;
  END IF;

  UPDATE public.cond_unidades_veiculos ve SET arquivado = true, status = false
   WHERE ve.cond_unidade_id = p_unidade AND ve.usuario_id IN (
     SELECT usuario_id FROM public.cond_unidades_vinculos
      WHERE cond_unidade_id = p_unidade AND coalesce(lado,'proprietario') = v_sai);

  -- Lado que volta: reativa o que estava guardado
  UPDATE public.cond_unidades_vinculos SET arquivado = false, arquivado_em = NULL,
    is_residente = CASE WHEN papel IN ('proprietario','preposto') THEN true ELSE is_residente END
   WHERE cond_unidade_id = p_unidade AND coalesce(lado,'proprietario') = v_volta AND arquivado
     AND (p_acao = 'encerrar');
  IF p_acao = 'encerrar' THEN
    UPDATE public.cond_unidades_vinculos SET is_residente = true
     WHERE cond_unidade_id = p_unidade AND papel IN ('proprietario','preposto');
    UPDATE public.cond_unidades_veiculos ve SET arquivado = false
     WHERE ve.cond_unidade_id = p_unidade AND ve.arquivado AND ve.usuario_id IN (
       SELECT usuario_id FROM public.cond_unidades_vinculos
        WHERE cond_unidade_id = p_unidade AND coalesce(lado,'proprietario') = 'proprietario');
  END IF;

  UPDATE public.cond_unidades SET ocupacao = CASE WHEN p_acao = 'iniciar' THEN 'alugada' ELSE 'propria' END
   WHERE id = p_unidade;
END $$;

-- 6) Excluir bloco: transfere as unidades para outro bloco ou apaga tudo
CREATE OR REPLACE FUNCTION public.cond_bloco_excluir(p_bloco uuid, p_destino uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_cond uuid; v_cond_dest uuid; v_conf text;
BEGIN
  SELECT condominio_id INTO v_cond FROM public.cond_blocos WHERE id = p_bloco;
  IF v_cond IS NULL THEN RAISE EXCEPTION 'Bloco não encontrado.'; END IF;
  IF NOT (public.app_is_master() OR v_cond IN (SELECT public.cond_empresas_visiveis())) THEN
    RAISE EXCEPTION 'Sem permissão neste condomínio.';
  END IF;
  IF p_destino IS NOT NULL THEN
    SELECT condominio_id INTO v_cond_dest FROM public.cond_blocos WHERE id = p_destino;
    IF v_cond_dest IS DISTINCT FROM v_cond OR p_destino = p_bloco THEN RAISE EXCEPTION 'Bloco de destino inválido.'; END IF;
    SELECT string_agg(o.numero, ', ') INTO v_conf FROM public.cond_unidades o
      JOIN public.cond_unidades d ON d.cond_bloco_id = p_destino AND lower(d.numero) = lower(o.numero)
     WHERE o.cond_bloco_id = p_bloco;
    IF v_conf IS NOT NULL THEN
      RAISE EXCEPTION 'O bloco de destino já tem as unidades: %. Renomeie antes de transferir.', v_conf;
    END IF;
    UPDATE public.cond_unidades SET cond_bloco_id = p_destino WHERE cond_bloco_id = p_bloco;
  ELSIF to_regclass('public.cond_reservas') IS NOT NULL THEN
    EXECUTE 'UPDATE public.cond_reservas SET status = ''cancelada'' WHERE inicio >= now() AND cond_unidade_id IN (SELECT id FROM public.cond_unidades WHERE cond_bloco_id = $1)' USING p_bloco;
  END IF;
  DELETE FROM public.cond_blocos WHERE id = p_bloco;
END $$;

REVOKE ALL ON FUNCTION public.cond_unidade_locacao(uuid, text), public.cond_bloco_excluir(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cond_unidade_locacao(uuid, text), public.cond_bloco_excluir(uuid, uuid) TO authenticated;
