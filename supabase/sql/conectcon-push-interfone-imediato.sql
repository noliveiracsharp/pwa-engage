-- ConectCon HUB — Push imediato do interfone (rode no SQL Editor; idempotente)
-- Antes: o push só saía quando whats_avisados mudava (vazio na criação) → nada era enfileirado.
-- Agora: ao CRIAR a chamada, enfileira push para os moradores da 1ª etapa;
-- etapas seguintes continuam pelo whats_avisados, sem repetir quem já recebeu.

CREATE OR REPLACE FUNCTION public.push_interfone_rotulo(c public.cond_interfone_chamadas) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(b.nome || ' · ', '') || 'Unidade ' || un.numero
    FROM public.cond_unidades un LEFT JOIN public.cond_blocos b ON b.id = un.cond_bloco_id WHERE un.id = c.cond_unidade_id
$$;

CREATE OR REPLACE FUNCTION public.push_trg_interfone_novo() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ids uuid[];
BEGIN
  IF jsonb_typeof(NEW.etapas->0) <> 'array' THEN RETURN NEW; END IF;
  SELECT array_agg(DISTINCT x::uuid) INTO v_ids FROM jsonb_array_elements_text(NEW.etapas->0) x
   WHERE x ~ '^[0-9a-f-]{36}$';
  IF v_ids IS NULL THEN RETURN NEW; END IF;
  PERFORM public.push_enfileirar(v_ids, '🔔 Interfone tocando' || COALESCE(' · ' || public.push_interfone_rotulo(NEW), ''),
    NEW.visitante_nome || COALESCE(' — ' || NEW.motivo, '') || '. Toque para atender.',
    '/minha-unidade', 'interfone-' || NEW.id, true);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS push_interfone_novo ON public.cond_interfone_chamadas;
CREATE TRIGGER push_interfone_novo AFTER INSERT ON public.cond_interfone_chamadas
  FOR EACH ROW EXECUTE FUNCTION public.push_trg_interfone_novo();

CREATE OR REPLACE FUNCTION public.push_trg_interfone() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_novos uuid[];
BEGIN
  SELECT array_agg(x::uuid) INTO v_novos FROM unnest(NEW.whats_avisados) x
   WHERE NOT (x = ANY(COALESCE(OLD.whats_avisados, '{}'))) AND x ~ '^[0-9a-f-]{36}$'
     AND NOT (jsonb_typeof(NEW.etapas->0) = 'array' AND NEW.etapas->0 ? x);  -- 1ª etapa já recebeu na criação
  IF v_novos IS NULL THEN RETURN NEW; END IF;
  PERFORM public.push_enfileirar(v_novos, '🔔 Interfone tocando' || COALESCE(' · ' || public.push_interfone_rotulo(NEW), ''),
    NEW.visitante_nome || COALESCE(' — ' || NEW.motivo, '') || '. Toque para atender.',
    '/minha-unidade', 'interfone-' || NEW.id, true);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS push_interfone ON public.cond_interfone_chamadas;
CREATE TRIGGER push_interfone AFTER UPDATE OF whats_avisados ON public.cond_interfone_chamadas
  FOR EACH ROW EXECUTE FUNCTION public.push_trg_interfone();
