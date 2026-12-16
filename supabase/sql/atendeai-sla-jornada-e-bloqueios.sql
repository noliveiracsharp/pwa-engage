-- 1) Jornada de trabalho por departamento (quadro): o SLA só corre no expediente.
--    Vazio = 24 horas. Ex.: {"modo":"comercial","dias":[1,2,3,4,5],"inicio":"09:00","fim":"18:00"}
ALTER TABLE public.kanban_nome ADD COLUMN IF NOT EXISTS jornada jsonb;

-- 2) Lista de bloqueio (spam) de contatos por empresa
CREATE TABLE IF NOT EXISTS public.atendimentos_bloqueios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  telefone text NOT NULL,
  nome text,
  motivo text,
  bloqueado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, telefone)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.atendimentos_bloqueios TO authenticated;
GRANT ALL ON public.atendimentos_bloqueios TO service_role;
ALTER TABLE public.atendimentos_bloqueios ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS atendimentos_bloqueios_empresa ON public.atendimentos_bloqueios;
CREATE POLICY atendimentos_bloqueios_empresa ON public.atendimentos_bloqueios FOR ALL TO authenticated
  USING (public.app_is_master() OR empresa_id = public.app_usuario_empresa_id())
  WITH CHECK (public.app_is_master() OR empresa_id = public.app_usuario_empresa_id());

-- 3) Consulta usada pelo WhatsApp ao receber mensagem (compara só os dígitos;
--    aceita o número com ou sem o 55 do Brasil).
CREATE OR REPLACE FUNCTION public.atendimento_contato_bloqueado(p_token text, p_telefone text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_emp uuid; v_tel text := regexp_replace(coalesce(p_telefone,''), '\D', '', 'g');
BEGIN
  IF length(coalesce(p_token,'')) < 20 OR v_tel = '' THEN RETURN false; END IF;
  SELECT empresa_id INTO v_emp FROM public.empresas_instancias WHERE webhook_token = p_token LIMIT 1;
  IF v_emp IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.atendimentos_bloqueios b
     WHERE b.empresa_id = v_emp
       AND (b.telefone = v_tel OR '55' || b.telefone = v_tel OR b.telefone = '55' || v_tel)
  );
END $$;
REVOKE ALL ON FUNCTION public.atendimento_contato_bloqueado(text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.atendimento_contato_bloqueado(text, text) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
