-- ConectCon HUB — Aviso quando o cliente assina a Oferta pelo link público.
-- Idempotente. Rode uma vez no SQL Editor.

-- 1) Trava do aviso: marca quando o vendedor já foi avisado (evita aviso duplicado).
ALTER TABLE public.orcamentos ADD COLUMN IF NOT EXISTS assinatura_avisada_em timestamptz;
-- Ofertas já assinadas antes deste script não geram aviso retroativo.
UPDATE public.orcamentos SET assinatura_avisada_em = assinado_em
 WHERE assinado_em IS NOT NULL AND assinatura_avisada_em IS NULL;

-- 2) Notificação no celular (push) do vendedor assim que a assinatura é gravada.
CREATE OR REPLACE FUNCTION public.fn_orcamento_assinado_push()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.assinado_em IS NOT NULL AND OLD.assinado_em IS NULL AND NEW.usuario_id IS NOT NULL
     AND to_regclass('public.push_fila') IS NOT NULL THEN
    INSERT INTO public.push_fila (usuario_id, titulo, corpo, url, tag, urgente)
    VALUES (NEW.usuario_id,
            'Oferta ' || coalesce(NEW.numero, '') || ' assinada!',
            'Assinada por ' || coalesce(NEW.assinado_nome, 'o cliente') || '. Siga com a Ativação.',
            '/orcamentos', 'oferta-assinada-' || NEW.id, true);
  END IF;
  RETURN NEW;
EXCEPTION WHEN others THEN
  RETURN NEW; -- o aviso nunca pode impedir a assinatura
END $$;

DROP TRIGGER IF EXISTS trg_orcamento_assinado_push ON public.orcamentos;
CREATE TRIGGER trg_orcamento_assinado_push
AFTER UPDATE OF assinado_em ON public.orcamentos
FOR EACH ROW EXECUTE FUNCTION public.fn_orcamento_assinado_push();

NOTIFY pgrst, 'reload schema';
