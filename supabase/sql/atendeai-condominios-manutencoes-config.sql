-- Configurações de Manutenções por condomínio.
-- Execute após atendeai-condominios-gestao-unificada.sql. Não altera planos nem OS existentes.
BEGIN;
DO $$ BEGIN
 IF to_regprocedure('public.cond_gestao_autoriza(uuid,text,text)') IS NULL THEN
 RAISE EXCEPTION 'Instale atendeai-condominios-gestao-unificada.sql antes deste script.'; END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.cond_manutencoes_config (
 condominio_id uuid PRIMARY KEY REFERENCES public.empresas(id),
 antecedencia_dias integer NOT NULL DEFAULT 7 CHECK (antecedencia_dias BETWEEN 0 AND 365),
 horario time NOT NULL DEFAULT '09:00',
 exigir_justificativa boolean NOT NULL DEFAULT true,
 avisar_whatsapp boolean NOT NULL DEFAULT true,
 avisar_email boolean NOT NULL DEFAULT true,
 updated_at timestamptz NOT NULL DEFAULT now()
);
-- Acesso autenticado exclusivamente pelas RPCs abaixo; sem acesso direto nem anon.
REVOKE ALL ON public.cond_manutencoes_config FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.cond_manutencoes_config TO service_role;
ALTER TABLE public.cond_manutencoes_config ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.cond_manutencoes_config_ler(p_condominio uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE resultado jsonb;
BEGIN
 IF NOT coalesce(cond_gestao_autoriza(p_condominio,'/condominios/manutencoes','read'),false) THEN
 RAISE EXCEPTION 'Sem permissão para consultar as configurações deste condomínio.'; END IF;
 SELECT jsonb_build_object('antecedencia_dias',c.antecedencia_dias,'horario',to_char(c.horario,'HH24:MI'),
 'exigir_justificativa',c.exigir_justificativa,'avisar_whatsapp',c.avisar_whatsapp,'avisar_email',c.avisar_email)
 INTO resultado FROM cond_manutencoes_config c WHERE c.condominio_id=p_condominio;
 RETURN coalesce(resultado,jsonb_build_object('antecedencia_dias',7,'horario','09:00','exigir_justificativa',true,'avisar_whatsapp',true,'avisar_email',true));
END $$;
CREATE OR REPLACE FUNCTION public.cond_manutencoes_config_salvar(p_condominio uuid,p_valores jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NOT coalesce(cond_gestao_autoriza(p_condominio,'/condominios/manutencoes','update'),false) THEN
 RAISE EXCEPTION 'Sem permissão para alterar as configurações deste condomínio.'; END IF;
 IF p_valores IS NULL OR jsonb_typeof(p_valores)<>'object' OR
 NOT (p_valores ?& ARRAY['antecedencia_dias','horario','exigir_justificativa','avisar_whatsapp','avisar_email']) OR
 coalesce(p_valores->>'horario','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR
 coalesce(p_valores->>'antecedencia_dias','') !~ '^[0-9]{1,3}$' OR
 (p_valores->>'antecedencia_dias')::integer>365 OR
 jsonb_typeof(p_valores->'exigir_justificativa') IS DISTINCT FROM 'boolean' OR
 jsonb_typeof(p_valores->'avisar_whatsapp') IS DISTINCT FROM 'boolean' OR
 jsonb_typeof(p_valores->'avisar_email') IS DISTINCT FROM 'boolean' THEN
 RAISE EXCEPTION 'Configurações inválidas. Use antecedência de 0 a 365 dias e horário válido.'; END IF;
 INSERT INTO cond_manutencoes_config(condominio_id,antecedencia_dias,horario,exigir_justificativa,avisar_whatsapp,avisar_email)
 VALUES(p_condominio,(p_valores->>'antecedencia_dias')::integer,(p_valores->>'horario')::time,
 (p_valores->>'exigir_justificativa')::boolean,(p_valores->>'avisar_whatsapp')::boolean,(p_valores->>'avisar_email')::boolean)
 ON CONFLICT(condominio_id) DO UPDATE SET antecedencia_dias=excluded.antecedencia_dias,horario=excluded.horario,
 exigir_justificativa=excluded.exigir_justificativa,avisar_whatsapp=excluded.avisar_whatsapp,avisar_email=excluded.avisar_email,updated_at=now();
 RETURN jsonb_build_object('antecedencia_dias',(p_valores->>'antecedencia_dias')::integer,'horario',p_valores->>'horario',
 'exigir_justificativa',(p_valores->>'exigir_justificativa')::boolean,'avisar_whatsapp',(p_valores->>'avisar_whatsapp')::boolean,'avisar_email',(p_valores->>'avisar_email')::boolean);
END $$;
-- A regra de atraso também vale em gravações fora da tela. Não afeta OS já encerradas.
CREATE OR REPLACE FUNCTION public.cond_manutencao_validar_atraso()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF OLD.condominio_id IS NOT NULL AND NEW.status='concluida' AND OLD.status IS DISTINCT FROM 'concluida'
 AND (OLD.data_prevista AT TIME ZONE 'America/Sao_Paulo')::date < (now() AT TIME ZONE 'America/Sao_Paulo')::date
 AND coalesce((SELECT c.exigir_justificativa FROM cond_manutencoes_config c WHERE c.condominio_id=OLD.condominio_id),true)
 AND coalesce(NEW.observacoes,'') !~ '\[Atraso justificado em [^]]+\]:[^[:cntrl:]]*[^[:space:]]' THEN
 RAISE EXCEPTION 'Esta manutenção está atrasada. Informe a justificativa do atraso antes de concluir.'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cond_manutencao_validar_atraso ON public.manutencao_os;
CREATE TRIGGER cond_manutencao_validar_atraso BEFORE UPDATE OF status ON public.manutencao_os
FOR EACH ROW EXECUTE FUNCTION public.cond_manutencao_validar_atraso();
REVOKE ALL ON FUNCTION public.cond_manutencao_validar_atraso() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.cond_manutencoes_config_ler(uuid),public.cond_manutencoes_config_salvar(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cond_manutencoes_config_ler(uuid),public.cond_manutencoes_config_salvar(uuid,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
