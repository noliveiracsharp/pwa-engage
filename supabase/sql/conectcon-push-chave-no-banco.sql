-- ConectCon HUB — Chave de envio das notificações guardada no banco
-- Permite que qualquer hospedagem (ex.: Hostinger) envie push sem variáveis de ambiente.
-- Idempotente. Rode no SQL Editor.
BEGIN;
ALTER TABLE public.cond_interfone_segredo ADD COLUMN IF NOT EXISTS vapid_privada text;

CREATE OR REPLACE FUNCTION public.push_vapid(p_segredo text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_segredo IS DISTINCT FROM (SELECT valor FROM public.cond_interfone_segredo WHERE id = 1) THEN RAISE EXCEPTION 'Não autorizado'; END IF;
  RETURN (SELECT vapid_privada FROM public.cond_interfone_segredo WHERE id = 1);
END $$;

-- Grava a chave só se ainda estiver vazia (não sobrescreve).
CREATE OR REPLACE FUNCTION public.push_vapid_salvar(p_segredo text, p_valor text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_segredo IS DISTINCT FROM (SELECT valor FROM public.cond_interfone_segredo WHERE id = 1) THEN RAISE EXCEPTION 'Não autorizado'; END IF;
  IF length(coalesce(p_valor, '')) < 40 THEN RAISE EXCEPTION 'Chave inválida'; END IF;
  UPDATE public.cond_interfone_segredo SET vapid_privada = p_valor WHERE id = 1 AND vapid_privada IS NULL;
END $$;

REVOKE ALL ON FUNCTION public.push_vapid(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.push_vapid_salvar(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.push_vapid(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.push_vapid_salvar(text, text) TO anon, authenticated;
COMMIT;
