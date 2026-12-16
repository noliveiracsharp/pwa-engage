-- Atende.ai — Atalho "#kanban": a 1ª mensagem com #nome pula o robô e entra direto no Kanban.
-- Retorna a etapa inicial (humano) do Kanban cujo nome normalizado = tag.
CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE OR REPLACE FUNCTION public.fluxo_webhook_rota(p_token text, p_tag text)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE v_emp uuid; v_etapa uuid;
BEGIN
  SELECT empresa_id INTO v_emp FROM public.empresas_instancias
   WHERE webhook_token = p_token AND length(p_token) >= 20;
  IF v_emp IS NULL OR coalesce(p_tag,'') = '' THEN RETURN NULL; END IF;
  SELECT e.id INTO v_etapa
    FROM public.kanban_nome k
    JOIN public.kanban_etapas e ON e.kanban_nome_id = k.id
   WHERE k.empresa_id = v_emp
     AND regexp_replace(lower(unaccent(coalesce(k.nome,''))), '[^a-z0-9]+', '', 'g') = lower(p_tag)
     AND coalesce(e.is_default_encerrado, false) = false
   ORDER BY (e.is_default_humano IS TRUE) DESC, e.ordem NULLS LAST
   LIMIT 1;
  RETURN v_etapa;
END $$;

GRANT EXECUTE ON FUNCTION public.fluxo_webhook_rota(text, text) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
