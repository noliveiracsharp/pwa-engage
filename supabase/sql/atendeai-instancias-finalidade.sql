-- Finalidade das instâncias de WhatsApp: atendimento | notificacoes | ambos
ALTER TABLE public.empresas_instancias
  ADD COLUMN IF NOT EXISTS finalidade text NOT NULL DEFAULT 'ambos';
ALTER TABLE public.empresas_instancias DROP CONSTRAINT IF EXISTS empresas_instancias_finalidade_chk;
ALTER TABLE public.empresas_instancias
  ADD CONSTRAINT empresas_instancias_finalidade_chk CHECK (finalidade IN ('atendimento','notificacoes','ambos'));

-- Usada pelo recebimento (webhook) para não abrir atendimento em linhas de notificação.
CREATE OR REPLACE FUNCTION public.instancia_finalidade(p_token text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT finalidade FROM public.empresas_instancias
   WHERE webhook_token = p_token AND length(coalesce(p_token,'')) >= 20 LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.instancia_finalidade(text) FROM public;
GRANT EXECUTE ON FUNCTION public.instancia_finalidade(text) TO anon, authenticated;
