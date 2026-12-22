-- CRM → Planner. Execute depois de conectcon-crm-consolidado.sql e dos scripts do Planner.
-- v2: nomes de empresas compatíveis com titulo/nome e aliases legados.
-- Reaplicável. Não altera a régua nem envia mensagens. Aniversários são projeções anuais, não tarefas.
BEGIN;
ALTER TABLE public.tarefas_usuarios ADD COLUMN IF NOT EXISTS crm_interacao_id uuid REFERENCES public.crm_interacoes(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS tarefas_crm_interacao_unica ON public.tarefas_usuarios(crm_interacao_id) WHERE crm_interacao_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.crm_planner_sincronizar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE nome_cliente text; dia date;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.tarefas_usuarios WHERE crm_interacao_id=OLD.id AND status<>'concluida';
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' AND (NEW.empresa_id IS DISTINCT FROM OLD.empresa_id OR NEW.usuario_id IS DISTINCT FROM OLD.usuario_id OR NEW.cliente_id IS DISTINCT FROM OLD.cliente_id) AND EXISTS(SELECT 1 FROM public.tarefas_usuarios WHERE crm_interacao_id=OLD.id) THEN
    RAISE EXCEPTION 'A ação vinculada não pode mudar de empresa, cliente ou autor.';
  END IF;
  IF NEW.proxima_acao_em IS NULL OR nullif(btrim(NEW.proxima_acao_tipo),'') IS NULL THEN
    DELETE FROM public.tarefas_usuarios WHERE crm_interacao_id=NEW.id AND status<>'concluida';
    RETURN NEW;
  END IF;
  IF NEW.usuario_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.usuarios u WHERE u.id=NEW.usuario_id AND u.empresa_id=NEW.empresa_id) THEN
    RAISE EXCEPTION 'A próxima ação precisa de um responsável válido na empresa.';
  END IF;
  IF auth.uid() IS NOT NULL THEN
    IF public.fin_rpc_empresa(NEW.empresa_id) IS DISTINCT FROM NEW.empresa_id THEN
      RAISE EXCEPTION 'Empresa não autorizada.' USING ERRCODE='42501';
    END IF;
    IF TG_OP='INSERT' AND NEW.usuario_id IS DISTINCT FROM public.app_meu_usuario_id() THEN
      RAISE EXCEPTION 'Registre a próxima ação em sua própria agenda.' USING ERRCODE='42501';
    END IF;
    IF TG_OP='UPDATE' AND NOT public.app_ve_tudo() AND (OLD.usuario_id IS DISTINCT FROM public.app_meu_usuario_id() OR NEW.usuario_id IS DISTINCT FROM OLD.usuario_id) THEN
      RAISE EXCEPTION 'Sem permissão para alterar a próxima ação de outra pessoa.' USING ERRCODE='42501';
    END IF;
  END IF;
  SELECT coalesce(nullif(to_jsonb(e)->>'titulo',''),nullif(to_jsonb(e)->>'nome_fantasia',''),nullif(to_jsonb(e)->>'nome',''),to_jsonb(e)->>'razao_social') INTO nome_cliente FROM public.empresas e WHERE e.id=NEW.cliente_id;
  dia := (NEW.proxima_acao_em AT TIME ZONE 'America/Sao_Paulo')::date;
  INSERT INTO public.tarefas_usuarios(empresa_id,criado_por,responsavel_id,titulo,descricao,data_entrega,data_planejada,status,crm_interacao_id)
  VALUES(NEW.empresa_id,NEW.usuario_id,NEW.usuario_id,'[CRM] '||NEW.proxima_acao_tipo||' — '||coalesce(nome_cliente,'Cliente'),NEW.texto,dia,dia,'andamento',NEW.id)
  ON CONFLICT (crm_interacao_id) WHERE crm_interacao_id IS NOT NULL DO UPDATE SET
    titulo=EXCLUDED.titulo,descricao=EXCLUDED.descricao,data_entrega=EXCLUDED.data_entrega,
    data_planejada=EXCLUDED.data_planejada
  WHERE tarefas_usuarios.status<>'concluida';
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.crm_planner_sincronizar() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS crm_planner_sincronizar ON public.crm_interacoes;
CREATE TRIGGER crm_planner_sincronizar AFTER INSERT OR UPDATE OF proxima_acao_tipo,proxima_acao_em,texto,empresa_id,cliente_id,usuario_id
ON public.crm_interacoes FOR EACH ROW EXECUTE FUNCTION public.crm_planner_sincronizar();
DROP TRIGGER IF EXISTS crm_planner_remover ON public.crm_interacoes;
CREATE TRIGGER crm_planner_remover BEFORE DELETE ON public.crm_interacoes FOR EACH ROW EXECUTE FUNCTION public.crm_planner_sincronizar();
-- Instalação não reabre tarefas concluídas. Só materializa ações existentes com autoria válida.
INSERT INTO public.tarefas_usuarios(empresa_id,criado_por,responsavel_id,titulo,descricao,data_entrega,data_planejada,status,crm_interacao_id)
SELECT i.empresa_id,i.usuario_id,i.usuario_id,'[CRM] '||i.proxima_acao_tipo||' — '||coalesce(nullif(to_jsonb(e)->>'titulo',''),nullif(to_jsonb(e)->>'nome_fantasia',''),nullif(to_jsonb(e)->>'nome',''),to_jsonb(e)->>'razao_social','Cliente'),i.texto,
 (i.proxima_acao_em AT TIME ZONE 'America/Sao_Paulo')::date,(i.proxima_acao_em AT TIME ZONE 'America/Sao_Paulo')::date,'andamento',i.id
FROM public.crm_interacoes i JOIN public.usuarios u ON u.id=i.usuario_id AND u.empresa_id=i.empresa_id JOIN public.empresas e ON e.id=i.cliente_id
WHERE i.proxima_acao_em IS NOT NULL AND nullif(btrim(i.proxima_acao_tipo),'') IS NOT NULL
ON CONFLICT (crm_interacao_id) WHERE crm_interacao_id IS NOT NULL DO NOTHING;

CREATE OR REPLACE FUNCTION public.crm_planner_aniversario_data(p_nascimento date,p_ano int) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
 SELECT make_date(p_ano,extract(month FROM p_nascimento)::int,
 least(extract(day FROM p_nascimento)::int,extract(day FROM (make_date(p_ano,extract(month FROM p_nascimento)::int,1)+interval '1 month -1 day'))::int));
$$;
REVOKE ALL ON FUNCTION public.crm_planner_aniversario_data(date,int) FROM PUBLIC,anon;

CREATE OR REPLACE FUNCTION public.fn_crm_planner_aniversarios(p_empresa_id uuid,p_de date,p_ate date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid:=public.planner_empresa(p_empresa_id); resultado jsonb;
BEGIN
  IF public.fin_rpc_empresa(v) IS DISTINCT FROM v THEN RAISE EXCEPTION 'CRM não autorizado.' USING ERRCODE='42501'; END IF;
  IF p_de IS NULL OR p_ate IS NULL OR p_ate<p_de OR p_ate-p_de>400 THEN RAISE EXCEPTION 'Selecione até 400 dias.'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'cliente_id',s.cliente_id,'nome',s.nome,'cargo',s.cargo,
    'cliente',s.cliente,'telefone',s.telefone,'email',s.email,'dia',s.dia) ORDER BY s.dia,s.nome),'[]'::jsonb) INTO resultado FROM (
    SELECT c.id,c.cliente_id,c.nome,c.cargo,c.telefone,c.email,coalesce(nullif(to_jsonb(e)->>'titulo',''),nullif(to_jsonb(e)->>'nome_fantasia',''),nullif(to_jsonb(e)->>'nome',''),to_jsonb(e)->>'razao_social') cliente,
      public.crm_planner_aniversario_data(c.data_nascimento,y.ano) dia
    FROM public.crm_contatos c JOIN public.empresas e ON e.id=c.cliente_id AND e.empresa_pai_id=v
    CROSS JOIN generate_series(extract(year FROM p_de)::int,extract(year FROM p_ate)::int) y(ano)
    WHERE c.empresa_id=v AND c.ativo AND c.data_nascimento IS NOT NULL
      AND (public.app_ve_tudo() OR c.criado_por=auth.uid())
      AND public.crm_planner_aniversario_data(c.data_nascimento,y.ano) BETWEEN p_de AND p_ate
  ) s;
  RETURN resultado;
END $$;
REVOKE ALL ON FUNCTION public.fn_crm_planner_aniversarios(uuid,date,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_crm_planner_aniversarios(uuid,date,date) TO authenticated;

-- Sem contato significa ausência de interação de contato registrada; nota interna/IA não aquece o lead.
CREATE OR REPLACE FUNCTION public.fn_crm_leads_inativos(p_empresa_id uuid,p_dias int DEFAULT NULL,p_nunca boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid:=public.planner_empresa(p_empresa_id); resultado jsonb; hoje date:=(now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF public.fin_rpc_empresa(v) IS DISTINCT FROM v THEN RAISE EXCEPTION 'CRM não autorizado.' USING ERRCODE='42501'; END IF;
  IF p_dias IS NOT NULL AND p_dias NOT IN (30,60) THEN RAISE EXCEPTION 'Selecione 30 ou 60 dias.'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'ultimo_contato',s.ultimo)),'[]'::jsonb) INTO resultado FROM (
    SELECT e.id,x.ultimo FROM public.empresas e LEFT JOIN LATERAL (
      SELECT max(i.ocorrido_em) ultimo FROM public.crm_interacoes i WHERE i.empresa_id=v AND i.cliente_id=e.id
        AND i.tipo IN ('ligacao','visita','reuniao','whatsapp','email')
    ) x ON true WHERE e.empresa_pai_id=v AND e.is_lead
      AND (CASE WHEN p_nunca THEN x.ultimo IS NULL WHEN p_dias IS NOT NULL THEN x.ultimo IS NOT NULL AND hoje-(x.ultimo AT TIME ZONE 'America/Sao_Paulo')::date>p_dias ELSE true END)
    ORDER BY e.id LIMIT 2001
  ) s;
  RETURN jsonb_build_object('leads',resultado,'limitado',jsonb_array_length(resultado)>2000);
END $$;
REVOKE ALL ON FUNCTION public.fn_crm_leads_inativos(uuid,int,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_crm_leads_inativos(uuid,int,boolean) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
