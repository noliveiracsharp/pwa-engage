-- AtendeAI · Condomínios · Avisos — ciclo de vida (envio em segundo plano, cancelar, V2, arquivar,
-- reenviar/agendar, data final de visualização) e leituras ("dedo duro").
-- Rode no SQL Editor depois de atendeai-condominios-avisos.sql.

ALTER TABLE public.cond_avisos
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'enviado',
  ADD COLUMN IF NOT EXISTS expira_em date,
  ADD COLUMN IF NOT EXISTS agendado_para timestamptz,
  ADD COLUMN IF NOT EXISTS iniciado_em timestamptz,
  ADD COLUMN IF NOT EXISTS finalizado_em timestamptz,
  ADD COLUMN IF NOT EXISTS versao integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS aviso_origem_id uuid REFERENCES public.cond_avisos(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS natureza text NOT NULL DEFAULT 'aviso',
  ADD COLUMN IF NOT EXISTS motivo_cancelamento text,
  ADD COLUMN IF NOT EXISTS cancelado_em timestamptz,
  ADD COLUMN IF NOT EXISTS arquivado_em timestamptz;

ALTER TABLE public.cond_avisos DROP CONSTRAINT IF EXISTS cond_avisos_status_chk;
ALTER TABLE public.cond_avisos ADD CONSTRAINT cond_avisos_status_chk
  CHECK (status IN ('agendado','enviando','enviado','cancelado','substituido','arquivado'));
ALTER TABLE public.cond_avisos DROP CONSTRAINT IF EXISTS cond_avisos_natureza_chk;
ALTER TABLE public.cond_avisos ADD CONSTRAINT cond_avisos_natureza_chk CHECK (natureza IN ('aviso','cancelamento'));
CREATE INDEX IF NOT EXISTS cond_avisos_agendado_idx ON public.cond_avisos(agendado_para) WHERE status = 'agendado';

-- Leituras: uma linha por pessoa/canal na primeira vez que o aviso foi aberto.
CREATE TABLE IF NOT EXISTS public.cond_avisos_leituras (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  aviso_id uuid NOT NULL REFERENCES public.cond_avisos(id) ON DELETE CASCADE,
  envio_id uuid REFERENCES public.cond_avisos_envios(id) ON DELETE SET NULL,
  usuario_id uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
  canal text NOT NULL CHECK (canal IN ('email','whatsapp','sistema')),
  lido_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (aviso_id, usuario_id, canal)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_avisos_leituras TO authenticated;
GRANT ALL ON public.cond_avisos_leituras TO service_role;
ALTER TABLE public.cond_avisos_leituras ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_avisos_leituras_gestao ON public.cond_avisos_leituras;
CREATE POLICY cond_avisos_leituras_gestao ON public.cond_avisos_leituras FOR ALL TO authenticated
  USING (aviso_id IN (SELECT a.id FROM public.cond_avisos a WHERE public.app_is_master() OR a.condominio_id IN (SELECT public.cond_empresas_visiveis())))
  WITH CHECK (aviso_id IN (SELECT a.id FROM public.cond_avisos a WHERE public.app_is_master() OR a.condominio_id IN (SELECT public.cond_empresas_visiveis())));
CREATE INDEX IF NOT EXISTS cond_avisos_leituras_aviso_idx ON public.cond_avisos_leituras(aviso_id);

-- Registro de leitura pelo pixel do e-mail (rota pública). O id do envio é um UUID impossível de adivinhar;
-- a função só grava a primeira leitura e nunca devolve dados.
CREATE OR REPLACE FUNCTION public.cond_aviso_registrar_leitura(p_envio uuid, p_canal text DEFAULT 'email')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_canal NOT IN ('email','whatsapp','sistema') THEN RETURN; END IF;
  INSERT INTO public.cond_avisos_leituras (aviso_id, envio_id, usuario_id, canal)
  SELECT e.aviso_id, e.id, e.usuario_id, p_canal FROM public.cond_avisos_envios e WHERE e.id = p_envio
  ON CONFLICT (aviso_id, usuario_id, canal) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION public.cond_aviso_registrar_leitura(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cond_aviso_registrar_leitura(uuid, text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
