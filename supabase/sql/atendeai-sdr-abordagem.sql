-- Atende.ai — SDR: abordagem automática (e-mail + WhatsApp). Rode depois do atendeai-sdr-radar_v2.sql.
BEGIN;

ALTER TABLE public.sdr_leads
  ADD COLUMN IF NOT EXISTS cadencia_ativa boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cadencia_passo integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cadencia_proxima date,
  ADD COLUMN IF NOT EXISTS ultimo_contato_em timestamptz,
  ADD COLUMN IF NOT EXISTS ultimo_envio text,
  ADD COLUMN IF NOT EXISTS respondeu_em timestamptz;

CREATE TABLE IF NOT EXISTS public.sdr_cadencia_config (
  empresa_id uuid PRIMARY KEY REFERENCES public.empresas(id) ON DELETE CASCADE,
  passos jsonb NOT NULL DEFAULT '[]'::jsonb,
  limite_diario integer NOT NULL DEFAULT 30,
  instancia_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.sdr_cadencia_config ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sdr_cadencia_config TO authenticated;

DROP POLICY IF EXISTS sdr_cad_sel ON public.sdr_cadencia_config;
DROP POLICY IF EXISTS sdr_cad_ins ON public.sdr_cadencia_config;
DROP POLICY IF EXISTS sdr_cad_upd ON public.sdr_cadencia_config;
CREATE POLICY sdr_cad_sel ON public.sdr_cadencia_config FOR SELECT TO authenticated USING (empresa_id = ANY(public.app_empresas_leitura()));
CREATE POLICY sdr_cad_ins ON public.sdr_cadencia_config FOR INSERT TO authenticated WITH CHECK (empresa_id = ANY(public.app_empresas_leitura()));
CREATE POLICY sdr_cad_upd ON public.sdr_cadencia_config FOR UPDATE TO authenticated USING (empresa_id = ANY(public.app_empresas_leitura())) WITH CHECK (empresa_id = ANY(public.app_empresas_leitura()));

-- Resposta no WhatsApp: para a sequência e marca o lead como Qualificado (empresa do número que recebeu).
CREATE OR REPLACE FUNCTION public.sdr_lead_respondeu(p_token text, p_telefone text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_emp uuid; v_tel text := regexp_replace(coalesce(p_telefone,''), '\D', '', 'g'); v_n integer;
BEGIN
  IF length(coalesce(p_token,'')) < 20 OR length(v_tel) < 10 THEN RETURN 0; END IF;
  SELECT empresa_id INTO v_emp FROM public.empresas_instancias WHERE webhook_token = p_token LIMIT 1;
  IF v_emp IS NULL THEN RETURN 0; END IF;
  UPDATE public.sdr_leads SET cadencia_ativa = false, respondeu_em = now(),
         status = CASE WHEN status IN ('novo','contatado') THEN 'qualificado' ELSE status END, updated_at = now()
   WHERE empresa_id = v_emp AND cadencia_ativa
     AND right(regexp_replace(coalesce(whatsapp, telefone, ''), '\D', '', 'g'), 10) = right(v_tel, 10);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;
REVOKE ALL ON FUNCTION public.sdr_lead_respondeu(text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.sdr_lead_respondeu(text, text) TO anon, authenticated;

COMMIT;
NOTIFY pgrst, 'reload schema';
