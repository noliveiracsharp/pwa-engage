-- ConectCon HUB — Cores dos títulos push. Reaplicável.
-- Executar após conectcon-push-notificacoes.sql no banco próprio.
-- Só altera o título de NOVAS notificações. Não cria eventos, não muda
-- destinatários, corpo, URL, tag, prioridade, inscrição ou histórico.
BEGIN;

CREATE OR REPLACE FUNCTION public.push_titulo_colorido(p_titulo text, p_tag text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE v_cor text; v_texto text;
BEGIN
  IF p_titulo IS NULL THEN RETURN NULL; END IF;
  v_texto := regexp_replace(p_titulo, '^[[:space:]]*([🟡🔵🟢🔔][[:space:]]*)+', '');
  IF starts_with(COALESCE(p_tag, ''), 'fila-') THEN
    v_cor := '🟡';
  ELSIF starts_with(COALESCE(p_tag, ''), 'atend-wpp-')
     OR starts_with(COALESCE(p_tag, ''), 'atend-') THEN
    v_cor := '🔵';
  ELSIF starts_with(COALESCE(p_tag, ''), 'interfone-') THEN
    v_cor := '🔔';
  ELSIF starts_with(COALESCE(p_tag, ''), 'equipe-')
     AND v_texto ~* '^Chamado.*(atribu[ií]do|finalizado|encerrado|conclu[ií]do)' THEN
    v_cor := '🟢';
  ELSE
    RETURN p_titulo; -- outros avisos mantêm a apresentação atual
  END IF;
  RETURN v_cor || ' ' || v_texto;
END $$;
REVOKE ALL ON FUNCTION public.push_titulo_colorido(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.push_titulo_colorido(text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.push_trg_colorir_titulo()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  NEW.titulo := public.push_titulo_colorido(NEW.titulo, NEW.tag);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.push_trg_colorir_titulo() FROM PUBLIC;
DROP TRIGGER IF EXISTS push_colorir_titulo ON public.push_fila;
CREATE TRIGGER push_colorir_titulo BEFORE INSERT ON public.push_fila
  FOR EACH ROW EXECUTE FUNCTION public.push_trg_colorir_titulo();

COMMIT;