-- ============================================================
-- ConectCon Watchdog — Agentes de Diagnóstico e Auto-Cura (base)
-- Rode inteiro no SQL Editor. Pode ser reaplicado: não apaga agentes, diagnósticos nem comandos.
-- Requer (já instalados): atendeai-seguranca-v3.sql, atendeai-corrigir-acesso-parceiros.sql
--   e atendeai-interfone-whatsapp-achados.sql (tabela cond_interfone_segredo).
--
-- Regras centrais:
--   * Página pública e servidor só acessam por procedures; nenhuma tabela é liberada para anon.
--   * Auto-cura tem duas chaves por serviço: permitir_autocura_painel (equipe) e
--     permitir_autocura_publica (cliente no link). O campo antigo permitir_autocura vale só para o painel.
--   * Agente sem sinal há mais de 3 minutos é tratado como offline na leitura.
--   * Cada empresa tem a chave empresas.usa_agentes (desligada por padrão): só com ela ligada a equipe
--     vê a tela Agentes e a ação no atendimento. Ligue em Empresas → ficha da empresa → Dados gerais.
--   * O item de menu Agentes é criado no fim, para os perfis que já acessam Atendimentos.
-- ============================================================
BEGIN;

-- ------------------------------------------------------------
-- 1) Tabelas
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agente_dispositivos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nome text NOT NULL,
  token_hash text,
  token_prefix text,
  token_gerado_em timestamptz,
  hostname text,
  sistema_operacional text NOT NULL DEFAULT 'windows'
    CHECK (sistema_operacional IN ('windows', 'linux_arm64', 'linux_amd64')),
  versao_agente text,
  ip_local text,
  subrede_local text,
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'online', 'offline')),
  ultimo_heartbeat timestamptz,
  metricas_atuais jsonb NOT NULL DEFAULT '{}'::jsonb,
  servicos_monitorados jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(servicos_monitorados) = 'array'),
  equipamentos_esperados jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(equipamentos_esperados) = 'array'),
  autocura_automatica boolean NOT NULL DEFAULT false,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  criado_por uuid,
  alterado_por uuid
);
CREATE INDEX IF NOT EXISTS agente_dispositivos_empresa_idx ON public.agente_dispositivos (empresa_id);
CREATE INDEX IF NOT EXISTS agente_dispositivos_condominio_idx ON public.agente_dispositivos (condominio_id);
CREATE INDEX IF NOT EXISTS agente_dispositivos_status_idx ON public.agente_dispositivos (status);
CREATE UNIQUE INDEX IF NOT EXISTS agente_dispositivos_token_idx ON public.agente_dispositivos (token_hash) WHERE token_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.agente_diagnosticos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  dispositivo_id uuid NOT NULL REFERENCES public.agente_dispositivos(id) ON DELETE CASCADE,
  atendimento_id uuid,
  token_publico uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  expira_em timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  revogado_em timestamptz,
  origem text NOT NULL DEFAULT 'link_cliente' CHECK (origem IN ('painel', 'link_cliente', 'automatico')),
  status text NOT NULL DEFAULT 'aguardando' CHECK (status IN ('aguardando', 'executando', 'concluido', 'erro', 'timeout')),
  simulado boolean NOT NULL DEFAULT false,
  resumo_saude text CHECK (resumo_saude IN ('saudavel', 'atencao', 'critico')),
  latencia_gateway_ms numeric,
  latencia_internet_ms numeric,
  latencia_nuvem_ms numeric,
  perda_pacotes_pct numeric,
  resultado_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  acoes_autocura jsonb NOT NULL DEFAULT '[]'::jsonb,
  mensagem_erro text,
  iniciado_em timestamptz,
  concluido_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  criado_por uuid,
  alterado_por uuid
);
CREATE INDEX IF NOT EXISTS agente_diagnosticos_empresa_idx ON public.agente_diagnosticos (empresa_id);
CREATE INDEX IF NOT EXISTS agente_diagnosticos_condominio_idx ON public.agente_diagnosticos (condominio_id);
CREATE INDEX IF NOT EXISTS agente_diagnosticos_dispositivo_idx ON public.agente_diagnosticos (dispositivo_id, created_at DESC);
CREATE INDEX IF NOT EXISTS agente_diagnosticos_status_idx ON public.agente_diagnosticos (status);
CREATE INDEX IF NOT EXISTS agente_diagnosticos_atendimento_idx ON public.agente_diagnosticos (atendimento_id) WHERE atendimento_id IS NOT NULL;

-- Vínculo com o protocolo de atendimento: o diagnóstico sobrevive à exclusão do chamado.
DO $$ BEGIN
  IF to_regclass('public.atendimentos') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'agente_diagnosticos_atendimento_fk') THEN
    ALTER TABLE public.agente_diagnosticos ADD CONSTRAINT agente_diagnosticos_atendimento_fk
      FOREIGN KEY (atendimento_id) REFERENCES public.atendimentos(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.agente_comandos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  dispositivo_id uuid NOT NULL REFERENCES public.agente_dispositivos(id) ON DELETE CASCADE,
  diagnostico_id uuid REFERENCES public.agente_diagnosticos(id) ON DELETE SET NULL,
  tipo text NOT NULL CHECK (tipo IN ('RUN_DIAGNOSTIC', 'RESTART_SERVICE', 'PING_HOST')),
  origem text NOT NULL DEFAULT 'painel' CHECK (origem IN ('painel', 'publico', 'automatico')),
  simulado boolean NOT NULL DEFAULT false,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'enviado', 'executado', 'erro', 'timeout')),
  resposta jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_origem text,
  enviado_em timestamptz,
  executado_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  criado_por uuid,
  alterado_por uuid
);
CREATE INDEX IF NOT EXISTS agente_comandos_empresa_idx ON public.agente_comandos (empresa_id);
CREATE INDEX IF NOT EXISTS agente_comandos_condominio_idx ON public.agente_comandos (condominio_id);
CREATE INDEX IF NOT EXISTS agente_comandos_dispositivo_idx ON public.agente_comandos (dispositivo_id, created_at DESC);
CREATE INDEX IF NOT EXISTS agente_comandos_diagnostico_idx ON public.agente_comandos (diagnostico_id);
CREATE INDEX IF NOT EXISTS agente_comandos_status_idx ON public.agente_comandos (status);

-- Chave por empresa: nem toda vertical usa agentes (é assunto de quem atende condomínios).
ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS usa_agentes boolean NOT NULL DEFAULT false;

-- ------------------------------------------------------------
-- 2) Quem enxerga e quem opera
-- ------------------------------------------------------------
-- Equipe da empresa responsável pelo agente (e Master). O condomínio atendido não administra o agente.
CREATE OR REPLACE FUNCTION public.agente_visivel(p_empresa uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT public.app_is_master()
      OR p_empresa = public.app_usuario_empresa_id()
      OR p_empresa = ANY (public.app_empresas_leitura())
$$;

-- 'ler': tela de Agentes ou de Atendimentos (quem atende envia o diagnóstico). 'alterar': só quem altera em Agentes.
CREATE OR REPLACE FUNCTION public.agente_tem_tela(p_op text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.app_is_master() OR EXISTS (
    SELECT 1
      FROM public.usuarios u
      JOIN public.menu m ON m.perfil_id = u.perfil_id
      JOIN public.funcoes f ON f.id::text = coalesce(to_jsonb(m)->>'funcoes_id', to_jsonb(m)->>'funcao_id')
     WHERE (u.id::text = auth.uid()::text
            OR coalesce(to_jsonb(u)->>'auth_user_id', '') = auth.uid()::text
            OR lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')))
       AND to_jsonb(m)->'status' IS DISTINCT FROM 'false'::jsonb
       AND to_jsonb(f)->'status' IS DISTINCT FROM 'false'::jsonb
       AND CASE WHEN p_op = 'alterar'
                THEN f.path = '/agentes' AND to_jsonb(m)->'can_update' = 'true'::jsonb
                ELSE f.path IN ('/agentes', '/atendimentos') AND to_jsonb(m)->'can_read' = 'true'::jsonb END)
$$;

CREATE OR REPLACE FUNCTION public._agente_exigir(p_empresa uuid, p_op text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR p_empresa IS NULL OR NOT public.agente_visivel(p_empresa) THEN
    RAISE EXCEPTION 'Agente não encontrado.' USING errcode = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.empresas e WHERE e.id = p_empresa AND e.usa_agentes) THEN
    RAISE EXCEPTION 'Os Agentes de Diagnóstico não estão ativados para esta empresa.' USING errcode = '42501';
  END IF;
  IF NOT public.agente_tem_tela(p_op) THEN
    RAISE EXCEPTION 'Seu perfil não tem permissão para esta ação em Agentes.' USING errcode = '42501';
  END IF;
END $$;

-- Pedidos do servidor do ConectCon: mesma chave privada já usada pelas notificações e pelo chat do site.
CREATE OR REPLACE FUNCTION public._agente_exigir_servidor(p_segredo text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_segredo IS NULL OR p_segredo IS DISTINCT FROM (SELECT valor FROM public.cond_interfone_segredo WHERE id = 1) THEN
    RAISE EXCEPTION 'Não autorizado' USING errcode = '42501';
  END IF;
END $$;

-- Situação real do agente: sem sinal há mais de 3 minutos = offline.
CREATE OR REPLACE FUNCTION public._agente_status(d public.agente_dispositivos) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN NOT d.ativo THEN 'offline'
    WHEN d.token_hash IS NULL OR d.ultimo_heartbeat IS NULL THEN 'pendente'
    WHEN d.ultimo_heartbeat > now() - interval '3 minutes' THEN 'online'
    ELSE 'offline' END
$$;

-- ------------------------------------------------------------
-- 3) Proteção dos campos que só o agente/servidor alteram
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.agente_dispositivo_proteger() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF tg_op = 'INSERT' THEN
      NEW.token_hash := NULL; NEW.token_prefix := NULL; NEW.token_gerado_em := NULL;
      NEW.status := 'pendente'; NEW.ultimo_heartbeat := NULL; NEW.metricas_atuais := '{}'::jsonb;
      NEW.criado_por := auth.uid(); NEW.created_at := now();
    ELSE
      NEW.token_hash := OLD.token_hash; NEW.token_prefix := OLD.token_prefix; NEW.token_gerado_em := OLD.token_gerado_em;
      NEW.status := OLD.status; NEW.ultimo_heartbeat := OLD.ultimo_heartbeat; NEW.metricas_atuais := OLD.metricas_atuais;
      NEW.empresa_id := OLD.empresa_id; NEW.criado_por := OLD.criado_por; NEW.created_at := OLD.created_at;
    END IF;
    NEW.alterado_por := auth.uid();
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS agente_dispositivo_proteger ON public.agente_dispositivos;
CREATE TRIGGER agente_dispositivo_proteger BEFORE INSERT OR UPDATE ON public.agente_dispositivos
  FOR EACH ROW EXECUTE FUNCTION public.agente_dispositivo_proteger();

-- ------------------------------------------------------------
-- 4) Acesso às tabelas (RLS) — sem política aberta e sem anon
-- ------------------------------------------------------------
ALTER TABLE public.agente_dispositivos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agente_diagnosticos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agente_comandos ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.agente_dispositivos, public.agente_diagnosticos, public.agente_comandos FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agente_dispositivos TO authenticated;
-- Diagnósticos e comandos só nascem e mudam pelas procedures (regras de trava, limite e auditoria).
GRANT SELECT ON public.agente_diagnosticos, public.agente_comandos TO authenticated;
GRANT ALL ON public.agente_dispositivos, public.agente_diagnosticos, public.agente_comandos TO service_role;

DROP POLICY IF EXISTS agente_dispositivos_ler ON public.agente_dispositivos;
CREATE POLICY agente_dispositivos_ler ON public.agente_dispositivos FOR SELECT TO authenticated
  USING (public.agente_visivel(empresa_id));
DROP POLICY IF EXISTS agente_dispositivos_incluir ON public.agente_dispositivos;
CREATE POLICY agente_dispositivos_incluir ON public.agente_dispositivos FOR INSERT TO authenticated
  WITH CHECK (public.agente_visivel(empresa_id) AND condominio_id IN (SELECT e.id FROM public.empresas e));
DROP POLICY IF EXISTS agente_dispositivos_alterar ON public.agente_dispositivos;
CREATE POLICY agente_dispositivos_alterar ON public.agente_dispositivos FOR UPDATE TO authenticated
  USING (public.agente_visivel(empresa_id))
  WITH CHECK (public.agente_visivel(empresa_id) AND condominio_id IN (SELECT e.id FROM public.empresas e));
DROP POLICY IF EXISTS agente_dispositivos_excluir ON public.agente_dispositivos;
CREATE POLICY agente_dispositivos_excluir ON public.agente_dispositivos FOR DELETE TO authenticated
  USING (public.agente_visivel(empresa_id));

DROP POLICY IF EXISTS agente_diagnosticos_ler ON public.agente_diagnosticos;
CREATE POLICY agente_diagnosticos_ler ON public.agente_diagnosticos FOR SELECT TO authenticated
  USING (public.agente_visivel(empresa_id));
DROP POLICY IF EXISTS agente_comandos_ler ON public.agente_comandos;
CREATE POLICY agente_comandos_ler ON public.agente_comandos FOR SELECT TO authenticated
  USING (public.agente_visivel(empresa_id));

-- Incluir/alterar/excluir agentes também respeita o perfil (tela /agentes).
DO $$ BEGIN
  IF to_regclass('public.seguranca_tabela_tela') IS NOT NULL THEN
    INSERT INTO public.seguranca_tabela_tela (tabela, path) VALUES ('agente_dispositivos', '/agentes') ON CONFLICT DO NOTHING;
  END IF;
  IF to_regprocedure('public.app_validar_permissao()') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS zz_validar_permissao ON public.agente_dispositivos;
    CREATE TRIGGER zz_validar_permissao BEFORE INSERT OR UPDATE OR DELETE ON public.agente_dispositivos
      FOR EACH ROW EXECUTE FUNCTION public.app_validar_permissao();
  END IF;
END $$;

-- ------------------------------------------------------------
-- 5) Leitura das telas (fn_lista_*: SQL, STABLE, INVOKER, sem SET, colunas nomeadas)
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS public.fn_lista_agente_dispositivos();
CREATE FUNCTION public.fn_lista_agente_dispositivos() RETURNS SETOF public.agente_dispositivos
LANGUAGE sql STABLE SECURITY INVOKER AS $$
  SELECT t.id, t.empresa_id, t.condominio_id, t.nome,
         NULL::text, t.token_prefix, t.token_gerado_em, t.hostname, t.sistema_operacional, t.versao_agente,
         t.ip_local, t.subrede_local,
         CASE WHEN NOT t.ativo THEN 'offline'
              WHEN t.token_hash IS NULL OR t.ultimo_heartbeat IS NULL THEN 'pendente'
              WHEN t.ultimo_heartbeat > now() - interval '3 minutes' THEN 'online'
              ELSE 'offline' END,
         t.ultimo_heartbeat, t.metricas_atuais, t.servicos_monitorados, t.equipamentos_esperados,
         t.autocura_automatica, t.ativo, t.created_at, t.updated_at, t.criado_por, t.alterado_por
    FROM public.agente_dispositivos t WHERE auth.uid() IS NOT NULL
$$;

DROP FUNCTION IF EXISTS public.fn_lista_agente_diagnosticos();
CREATE FUNCTION public.fn_lista_agente_diagnosticos() RETURNS SETOF public.agente_diagnosticos
LANGUAGE sql STABLE SECURITY INVOKER AS $$
  SELECT t.id, t.empresa_id, t.condominio_id, t.dispositivo_id, t.atendimento_id, t.token_publico, t.expira_em,
         t.revogado_em, t.origem, t.status, t.simulado, t.resumo_saude, t.latencia_gateway_ms, t.latencia_internet_ms,
         t.latencia_nuvem_ms, t.perda_pacotes_pct, t.resultado_json, t.acoes_autocura, t.mensagem_erro,
         t.iniciado_em, t.concluido_em, t.created_at, t.updated_at, t.criado_por, t.alterado_por
    FROM public.agente_diagnosticos t WHERE auth.uid() IS NOT NULL
$$;

DROP FUNCTION IF EXISTS public.fn_lista_agente_comandos();
CREATE FUNCTION public.fn_lista_agente_comandos() RETURNS SETOF public.agente_comandos
LANGUAGE sql STABLE SECURITY INVOKER AS $$
  SELECT t.id, t.empresa_id, t.condominio_id, t.dispositivo_id, t.diagnostico_id, t.tipo, t.origem, t.simulado,
         t.payload, t.status, t.resposta, t.ip_origem, t.enviado_em, t.executado_em, t.created_at, t.updated_at,
         t.criado_por, t.alterado_por
    FROM public.agente_comandos t WHERE auth.uid() IS NOT NULL
$$;

-- ------------------------------------------------------------
-- 6) Peças internas (não liberadas para ninguém)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._agente_ip() RETURNS text
LANGUAGE plpgsql STABLE AS $$
DECLARE ip text;
BEGIN
  BEGIN ip := split_part(current_setting('request.headers', true)::json->>'x-forwarded-for', ',', 1);
  EXCEPTION WHEN OTHERS THEN ip := NULL; END;
  RETURN NULLIF(btrim(ip), '');
END $$;

-- Serviço liberado para reinício na origem informada ('painel' ou 'publica').
CREATE OR REPLACE FUNCTION public._agente_servico_liberado(p_servicos jsonb, p_servico text, p_origem text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_servicos) = 'array' THEN p_servicos ELSE '[]'::jsonb END) s
     WHERE s->>'nome_tecnico' = p_servico AND coalesce(p_servico, '') <> ''
       AND CASE WHEN p_origem = 'publica' THEN s->'permitir_autocura_publica' = 'true'::jsonb
                ELSE coalesce(s->'permitir_autocura_painel', s->'permitir_autocura') = 'true'::jsonb END)
$$;

-- Comandos e diagnósticos sem resposta em 2 minutos deixam de ficar "em andamento".
CREATE OR REPLACE FUNCTION public._agente_vencer(p_dispositivo uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.agente_comandos SET status = 'timeout', updated_at = now(),
         resposta = resposta || jsonb_build_object('mensagem', 'O servidor local não respondeu a tempo.')
   WHERE dispositivo_id = p_dispositivo AND status IN ('pendente', 'enviado') AND created_at < now() - interval '2 minutes';
  UPDATE public.agente_diagnosticos SET status = 'timeout', concluido_em = now(), updated_at = now(),
         mensagem_erro = 'O servidor local não respondeu a tempo.'
   WHERE dispositivo_id = p_dispositivo AND status = 'executando' AND iniciado_em < now() - interval '2 minutes';
END $$;

-- Resumo das tentativas de auto-cura do diagnóstico, sempre derivado dos comandos.
CREATE OR REPLACE FUNCTION public._agente_acoes(p_diagnostico uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.agente_diagnosticos g SET updated_at = now(), acoes_autocura = coalesce((
    SELECT jsonb_agg(jsonb_build_object('comando_id', c.id, 'servico', c.payload->>'servico', 'origem', c.origem,
             'status', c.status, 'solicitado_em', c.created_at, 'executado_em', c.executado_em,
             'mensagem', c.resposta->>'mensagem') ORDER BY c.created_at)
      FROM public.agente_comandos c WHERE c.diagnostico_id = g.id AND c.tipo = 'RESTART_SERVICE'), '[]'::jsonb)
   WHERE g.id = p_diagnostico
$$;

CREATE OR REPLACE FUNCTION public._agente_enfileirar(d public.agente_dispositivos, p_tipo text, p_payload jsonb,
  p_diagnostico uuid, p_origem text, p_simulado boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid;
BEGIN
  INSERT INTO public.agente_comandos (empresa_id, condominio_id, dispositivo_id, diagnostico_id, tipo, origem, simulado,
                                      payload, ip_origem, criado_por)
  VALUES (d.empresa_id, d.condominio_id, d.id, p_diagnostico, p_tipo, p_origem, coalesce(p_simulado, false),
          coalesce(p_payload, '{}'::jsonb), CASE WHEN p_origem = 'publico' THEN public._agente_ip() END, auth.uid())
  RETURNING id INTO v;
  IF p_tipo = 'RESTART_SERVICE' AND p_diagnostico IS NOT NULL THEN PERFORM public._agente_acoes(p_diagnostico); END IF;
  RETURN v;
END $$;

-- O que o agente precisa saber para executar o diagnóstico.
CREATE OR REPLACE FUNCTION public._agente_roteiro(d public.agente_dispositivos) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('servicos', d.servicos_monitorados, 'equipamentos', d.equipamentos_esperados, 'subrede', d.subrede_local)
$$;

-- ------------------------------------------------------------
-- 7) Painel (usuário logado)
-- ------------------------------------------------------------
-- Gera (ou troca) a chave do agente. O valor completo só existe neste retorno; o banco guarda apenas o SHA-256.
CREATE OR REPLACE FUNCTION public.agente_token_gerar(p_dispositivo uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d public.agente_dispositivos; v text;
BEGIN
  SELECT * INTO d FROM public.agente_dispositivos WHERE id = p_dispositivo FOR UPDATE;
  PERFORM public._agente_exigir(d.empresa_id, 'alterar');
  v := 'cc_live_' || replace(gen_random_uuid()::text, '-', '');
  UPDATE public.agente_dispositivos
     SET token_hash = encode(sha256(convert_to(v, 'UTF8')), 'hex'), token_prefix = left(v, 12), token_gerado_em = now(),
         status = 'pendente', ultimo_heartbeat = NULL, alterado_por = auth.uid()
   WHERE id = d.id;
  RETURN v;
END $$;

-- Cria o diagnóstico: link para o cliente (aguardando) ou execução imediata pelo painel (p_iniciar).
CREATE OR REPLACE FUNCTION public.agente_diagnostico_criar(p_dispositivo uuid, p_origem text DEFAULT 'link_cliente',
  p_atendimento uuid DEFAULT NULL, p_simulado boolean DEFAULT false, p_iniciar boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d public.agente_dispositivos; g public.agente_diagnosticos; v_cmd uuid;
BEGIN
  SELECT * INTO d FROM public.agente_dispositivos WHERE id = p_dispositivo;
  PERFORM public._agente_exigir(d.empresa_id, 'ler');
  IF coalesce(p_origem, '') NOT IN ('painel', 'link_cliente') THEN RAISE EXCEPTION 'Origem inválida.'; END IF;
  IF NOT d.ativo THEN RAISE EXCEPTION 'Este agente está desativado.'; END IF;
  IF p_atendimento IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.atendimentos a WHERE a.id = p_atendimento AND a.empresa_id = d.empresa_id) THEN
    RAISE EXCEPTION 'O atendimento informado não pertence à empresa deste agente.';
  END IF;
  PERFORM public._agente_vencer(d.id);
  IF coalesce(p_iniciar, false) AND NOT coalesce(p_simulado, false) AND public._agente_status(d) <> 'online' THEN
    RAISE EXCEPTION 'O agente está sem comunicação. Verifique se o servidor local está ligado e com internet.';
  END IF;
  INSERT INTO public.agente_diagnosticos (empresa_id, condominio_id, dispositivo_id, atendimento_id, origem, simulado,
                                          status, iniciado_em, criado_por, alterado_por)
  VALUES (d.empresa_id, d.condominio_id, d.id, p_atendimento, p_origem, coalesce(p_simulado, false),
          CASE WHEN coalesce(p_iniciar, false) THEN 'executando' ELSE 'aguardando' END,
          CASE WHEN coalesce(p_iniciar, false) THEN now() END, auth.uid(), auth.uid())
  RETURNING * INTO g;
  IF coalesce(p_iniciar, false) THEN
    v_cmd := public._agente_enfileirar(d, 'RUN_DIAGNOSTIC', public._agente_roteiro(d), g.id, 'painel', g.simulado);
  END IF;
  RETURN jsonb_build_object('diagnostico_id', g.id, 'token_publico', g.token_publico, 'expira_em', g.expira_em,
                            'simulado', g.simulado, 'comando_id', v_cmd);
END $$;

-- Invalida o link enviado ao cliente (ex.: encaminhado para o grupo errado).
CREATE OR REPLACE FUNCTION public.agente_diagnostico_revogar(p_diagnostico uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g public.agente_diagnosticos;
BEGIN
  SELECT * INTO g FROM public.agente_diagnosticos WHERE id = p_diagnostico FOR UPDATE;
  PERFORM public._agente_exigir(g.empresa_id, 'ler');
  UPDATE public.agente_diagnosticos SET revogado_em = coalesce(revogado_em, now()), alterado_por = auth.uid(), updated_at = now()
   WHERE id = g.id;
  RETURN true;
END $$;

-- Reinício pelo painel: só serviço liberado para a equipe e sem outro reinício em andamento.
CREATE OR REPLACE FUNCTION public.agente_servico_reiniciar(p_dispositivo uuid, p_servico text,
  p_diagnostico uuid DEFAULT NULL, p_simulado boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d public.agente_dispositivos; g public.agente_diagnosticos; v_sim boolean := coalesce(p_simulado, false); v_cmd uuid;
BEGIN
  SELECT * INTO d FROM public.agente_dispositivos WHERE id = p_dispositivo FOR UPDATE;
  PERFORM public._agente_exigir(d.empresa_id, 'alterar');
  IF NOT d.ativo THEN RAISE EXCEPTION 'Este agente está desativado.'; END IF;
  IF p_diagnostico IS NOT NULL THEN
    SELECT * INTO g FROM public.agente_diagnosticos WHERE id = p_diagnostico AND dispositivo_id = d.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Diagnóstico não encontrado para este agente.'; END IF;
    v_sim := g.simulado;
  END IF;
  IF NOT public._agente_servico_liberado(d.servicos_monitorados, p_servico, 'painel') THEN
    RAISE EXCEPTION 'Este serviço não está liberado para reinício.';
  END IF;
  PERFORM public._agente_vencer(d.id);
  IF NOT v_sim AND public._agente_status(d) <> 'online' THEN
    RAISE EXCEPTION 'O agente está sem comunicação. Verifique se o servidor local está ligado e com internet.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.agente_comandos c WHERE c.dispositivo_id = d.id AND c.tipo = 'RESTART_SERVICE'
               AND c.payload->>'servico' = p_servico AND c.status IN ('pendente', 'enviado')) THEN
    RAISE EXCEPTION 'Já existe um reinício deste serviço em andamento.';
  END IF;
  v_cmd := public._agente_enfileirar(d, 'RESTART_SERVICE', jsonb_build_object('servico', p_servico), p_diagnostico, 'painel', v_sim);
  RETURN jsonb_build_object('comando_id', v_cmd, 'simulado', v_sim);
END $$;

-- ------------------------------------------------------------
-- 8) Página pública do link (sem login, só pelo token)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.obter_diagnostico_publico(p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g public.agente_diagnosticos; d public.agente_dispositivos; c jsonb;
BEGIN
  IF p_token IS NULL THEN RETURN jsonb_build_object('encontrado', false); END IF;
  SELECT * INTO g FROM public.agente_diagnosticos WHERE token_publico = p_token;
  IF NOT FOUND OR g.revogado_em IS NOT NULL OR g.expira_em <= now() THEN RETURN jsonb_build_object('encontrado', false); END IF;
  PERFORM public._agente_vencer(g.dispositivo_id);
  SELECT * INTO g FROM public.agente_diagnosticos WHERE id = g.id;
  SELECT * INTO d FROM public.agente_dispositivos WHERE id = g.dispositivo_id;
  SELECT to_jsonb(e) INTO c FROM public.empresas e WHERE e.id = g.condominio_id;
  RETURN jsonb_build_object('encontrado', true, 'status', g.status, 'resumo_saude', g.resumo_saude, 'simulado', g.simulado,
    'resultado', g.resultado_json, 'acoes_autocura', g.acoes_autocura, 'mensagem_erro', g.mensagem_erro,
    'iniciado_em', g.iniciado_em, 'concluido_em', g.concluido_em, 'expira_em', g.expira_em,
    'dispositivo', jsonb_build_object('nome', d.nome, 'sistema_operacional', d.sistema_operacional, 'status', public._agente_status(d)),
    -- Somente os serviços que o cliente pode restaurar pelo link.
    'servicos_restauraveis', coalesce((SELECT jsonb_agg(s->>'nome_tecnico') FROM jsonb_array_elements(d.servicos_monitorados) s
                                        WHERE s->'permitir_autocura_publica' = 'true'::jsonb), '[]'::jsonb),
    'marca', jsonb_build_object(
      'nome', coalesce(NULLIF(c->>'titulo', ''), NULLIF(c->>'nome_fantasia', ''), NULLIF(c->>'razao_social', ''), c->>'nome'),
      'logo', coalesce(NULLIF(c->>'logo', ''), NULLIF(c->>'logo_url', '')), 'logo_escuro', NULLIF(c->>'logo_escuro', ''),
      'cor_primaria_claro', NULLIF(c->>'cor_primaria_claro', ''), 'cor_primaria_escuro', NULLIF(c->>'cor_primaria_escuro', '')));
END $$;

-- Motivos devolvidos (ok=false): link, inativo, offline, aguarde, limite.
CREATE OR REPLACE FUNCTION public.iniciar_diagnostico_publico(p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g public.agente_diagnosticos; d public.agente_dispositivos; v_qtd int; v_ultimo timestamptz; v_cmd uuid;
BEGIN
  SELECT * INTO g FROM public.agente_diagnosticos WHERE token_publico = p_token FOR UPDATE;
  IF NOT FOUND OR g.revogado_em IS NOT NULL OR g.expira_em <= now() THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'link');
  END IF;
  PERFORM public._agente_vencer(g.dispositivo_id);
  SELECT * INTO g FROM public.agente_diagnosticos WHERE id = g.id;
  SELECT * INTO d FROM public.agente_dispositivos WHERE id = g.dispositivo_id;
  IF NOT d.ativo THEN RETURN jsonb_build_object('ok', false, 'motivo', 'inativo'); END IF;
  IF g.status = 'executando' THEN
    -- Clique repetido: devolve a execução em curso, sem duplicar o comando.
    RETURN jsonb_build_object('ok', true, 'em_andamento', true, 'diagnostico_id', g.id, 'comando_id',
      (SELECT c.id FROM public.agente_comandos c WHERE c.diagnostico_id = g.id AND c.tipo = 'RUN_DIAGNOSTIC'
         AND c.status IN ('pendente', 'enviado') ORDER BY c.created_at DESC LIMIT 1));
  END IF;
  IF NOT g.simulado AND public._agente_status(d) <> 'online' THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'offline');
  END IF;
  SELECT count(*), max(c.created_at) INTO v_qtd, v_ultimo FROM public.agente_comandos c
   WHERE c.diagnostico_id = g.id AND c.tipo = 'RUN_DIAGNOSTIC';
  IF v_qtd >= 30 THEN RETURN jsonb_build_object('ok', false, 'motivo', 'limite'); END IF;
  IF v_ultimo > now() - interval '20 seconds' THEN RETURN jsonb_build_object('ok', false, 'motivo', 'aguarde'); END IF;
  UPDATE public.agente_diagnosticos SET status = 'executando', iniciado_em = now(), concluido_em = NULL,
         mensagem_erro = NULL, updated_at = now() WHERE id = g.id;
  v_cmd := public._agente_enfileirar(d, 'RUN_DIAGNOSTIC', public._agente_roteiro(d), g.id, 'publico', g.simulado);
  RETURN jsonb_build_object('ok', true, 'diagnostico_id', g.id, 'comando_id', v_cmd);
END $$;

-- Motivos devolvidos (ok=false): link, inativo, estado, servico, offline, em_andamento, aguarde, limite.
CREATE OR REPLACE FUNCTION public.solicitar_autocura_publica(p_token uuid, p_servico text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g public.agente_diagnosticos; d public.agente_dispositivos; v_qtd int; v_ultimo timestamptz; v_cmd uuid;
BEGIN
  SELECT * INTO g FROM public.agente_diagnosticos WHERE token_publico = p_token FOR UPDATE;
  IF NOT FOUND OR g.revogado_em IS NOT NULL OR g.expira_em <= now() THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'link');
  END IF;
  SELECT * INTO d FROM public.agente_dispositivos WHERE id = g.dispositivo_id FOR UPDATE;
  IF NOT d.ativo THEN RETURN jsonb_build_object('ok', false, 'motivo', 'inativo'); END IF;
  IF g.status <> 'concluido' THEN RETURN jsonb_build_object('ok', false, 'motivo', 'estado'); END IF;
  -- O link só restaura o que foi liberado para o cliente; o que é só da equipe nunca passa por aqui.
  IF NOT public._agente_servico_liberado(d.servicos_monitorados, p_servico, 'publica') THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'servico');
  END IF;
  PERFORM public._agente_vencer(d.id);
  IF NOT g.simulado AND public._agente_status(d) <> 'online' THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'offline');
  END IF;
  IF EXISTS (SELECT 1 FROM public.agente_comandos c WHERE c.dispositivo_id = d.id AND c.tipo = 'RESTART_SERVICE'
               AND c.payload->>'servico' = p_servico AND c.status IN ('pendente', 'enviado')) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'em_andamento');
  END IF;
  IF EXISTS (SELECT 1 FROM public.agente_comandos c WHERE c.dispositivo_id = d.id AND c.tipo = 'RESTART_SERVICE'
               AND c.payload->>'servico' = p_servico AND c.origem = 'publico' AND c.created_at > now() - interval '2 minutes') THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'aguarde');
  END IF;
  SELECT count(*) INTO v_qtd FROM public.agente_comandos c
   WHERE c.diagnostico_id = g.id AND c.tipo = 'RESTART_SERVICE' AND c.payload->>'servico' = p_servico;
  IF v_qtd >= 3 THEN RETURN jsonb_build_object('ok', false, 'motivo', 'limite'); END IF;
  v_cmd := public._agente_enfileirar(d, 'RESTART_SERVICE', jsonb_build_object('servico', p_servico), g.id, 'publico', g.simulado);
  RETURN jsonb_build_object('ok', true, 'comando_id', v_cmd);
END $$;

-- ------------------------------------------------------------
-- 9) Servidor do ConectCon (chave privada do servidor em todo pedido)
-- ------------------------------------------------------------
-- Confere a chave apresentada pelo agente ao conectar.
CREATE OR REPLACE FUNCTION public.agente_hub_autenticar(p_segredo text, p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE d public.agente_dispositivos;
BEGIN
  PERFORM public._agente_exigir_servidor(p_segredo);
  IF p_token IS NULL OR p_token !~ '^cc_live_[0-9a-f]{32}$' THEN RETURN jsonb_build_object('ok', false); END IF;
  SELECT * INTO d FROM public.agente_dispositivos WHERE token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  IF NOT FOUND OR NOT d.ativo THEN RETURN jsonb_build_object('ok', false); END IF;
  RETURN jsonb_build_object('ok', true, 'dispositivo_id', d.id, 'sistema_operacional', d.sistema_operacional,
    'autocura_automatica', d.autocura_automatica, 'roteiro', public._agente_roteiro(d));
END $$;

-- Sinal de vida. Grava no máximo a cada 60 s por agente (a regra de 3 minutos absorve a folga).
CREATE OR REPLACE FUNCTION public.agente_hub_heartbeat(p_segredo text, p_dispositivo uuid, p_dados jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d public.agente_dispositivos; j jsonb := coalesce(p_dados, '{}'::jsonb);
BEGIN
  PERFORM public._agente_exigir_servidor(p_segredo);
  SELECT * INTO d FROM public.agente_dispositivos WHERE id = p_dispositivo FOR UPDATE;
  IF NOT FOUND OR NOT d.ativo OR d.token_hash IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
  IF d.status = 'online' AND d.ultimo_heartbeat > now() - interval '60 seconds' THEN
    RETURN jsonb_build_object('ok', true, 'gravado', false);
  END IF;
  UPDATE public.agente_dispositivos SET status = 'online', ultimo_heartbeat = now(),
         metricas_atuais = CASE WHEN jsonb_typeof(j->'metricas') = 'object' THEN j->'metricas' ELSE metricas_atuais END,
         hostname = coalesce(NULLIF(left(j->>'hostname', 200), ''), hostname),
         versao_agente = coalesce(NULLIF(left(j->>'versao_agente', 60), ''), versao_agente),
         ip_local = coalesce(NULLIF(left(j->>'ip_local', 60), ''), ip_local),
         subrede_local = coalesce(NULLIF(left(j->>'subrede_local', 60), ''), subrede_local),
         sistema_operacional = CASE WHEN j->>'sistema_operacional' IN ('windows', 'linux_arm64', 'linux_amd64')
                                    THEN j->>'sistema_operacional' ELSE sistema_operacional END
   WHERE id = d.id;
  RETURN jsonb_build_object('ok', true, 'gravado', true);
END $$;

-- Reserva comandos pendentes para envio (cada comando sai uma única vez).
-- p_reais = true: só comandos de verdade (o servidor externo nunca recebe simulação).
CREATE OR REPLACE FUNCTION public.agente_hub_comandos_reservar(p_segredo text, p_comando uuid DEFAULT NULL,
  p_dispositivo uuid DEFAULT NULL, p_reais boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb;
BEGIN
  PERFORM public._agente_exigir_servidor(p_segredo);
  IF p_comando IS NULL AND p_dispositivo IS NULL THEN RAISE EXCEPTION 'Informe o comando ou o agente.'; END IF;
  WITH alvo AS (
    SELECT c.id FROM public.agente_comandos c
     WHERE c.status = 'pendente' AND c.created_at > now() - interval '2 minutes'
       AND (p_comando IS NULL OR c.id = p_comando)
       AND (p_dispositivo IS NULL OR c.dispositivo_id = p_dispositivo)
       AND (NOT coalesce(p_reais, false) OR NOT c.simulado)
     ORDER BY c.created_at LIMIT 20 FOR UPDATE SKIP LOCKED),
  upd AS (
    UPDATE public.agente_comandos c SET status = 'enviado', enviado_em = now(), updated_at = now()
      FROM alvo WHERE c.id = alvo.id
    RETURNING c.id, c.dispositivo_id, c.diagnostico_id, c.tipo, c.payload, c.simulado, c.created_at)
  SELECT coalesce(jsonb_agg(jsonb_build_object('comando_id', u.id, 'dispositivo_id', u.dispositivo_id,
           'diagnostico_id', u.diagnostico_id, 'tipo', u.tipo, 'payload', u.payload, 'simulado', u.simulado,
           -- Serviços já restaurados neste diagnóstico (a simulação mostra o efeito do reinício).
           'restaurados', coalesce((SELECT jsonb_agg(DISTINCT x.payload->>'servico') FROM public.agente_comandos x
                                     WHERE x.diagnostico_id = u.diagnostico_id AND x.tipo = 'RESTART_SERVICE'
                                       AND x.status = 'executado'), '[]'::jsonb)) ORDER BY u.created_at), '[]'::jsonb)
    INTO r FROM upd u;
  RETURN r;
END $$;

-- Resultado de um comando. Repetição do mesmo resultado não altera nada (aplicado=false).
-- p_resumo: saúde calculada pelo servidor (saudavel/atencao/critico) quando a resposta é um diagnóstico válido.
CREATE OR REPLACE FUNCTION public.agente_hub_comando_concluir(p_segredo text, p_comando uuid, p_status text,
  p_resposta jsonb DEFAULT '{}'::jsonb, p_resumo text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.agente_comandos; j jsonb := coalesce(p_resposta, '{}'::jsonb); v_status text := p_status;
        v_final text; v_resultado jsonb;
BEGIN
  PERFORM public._agente_exigir_servidor(p_segredo);
  IF v_status NOT IN ('executado', 'erro', 'timeout') THEN RAISE EXCEPTION 'Situação inválida.'; END IF;
  SELECT * INTO c FROM public.agente_comandos WHERE id = p_comando FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'aplicado', false); END IF;
  -- Resposta atrasada ainda vale sobre um "sem resposta"; resultado já registrado não é reescrito.
  IF c.status NOT IN ('pendente', 'enviado', 'timeout') OR (c.status = 'timeout' AND v_status = 'timeout') THEN
    RETURN jsonb_build_object('ok', true, 'aplicado', false, 'tipo', c.tipo, 'diagnostico_id', c.diagnostico_id);
  END IF;
  IF c.tipo = 'RUN_DIAGNOSTIC' AND v_status = 'executado' AND coalesce(p_resumo, '') NOT IN ('saudavel', 'atencao', 'critico') THEN
    v_status := 'erro';
    j := jsonb_build_object('mensagem', 'O servidor local devolveu um resultado que não pôde ser lido.');
  END IF;
  UPDATE public.agente_comandos SET status = v_status, resposta = j, updated_at = now(),
         executado_em = CASE WHEN v_status = 'executado' THEN now() END
   WHERE id = c.id;

  IF c.diagnostico_id IS NOT NULL AND c.tipo = 'RUN_DIAGNOSTIC' THEN
    IF v_status = 'executado' THEN
      UPDATE public.agente_diagnosticos SET status = 'concluido', concluido_em = now(), updated_at = now(), mensagem_erro = NULL,
             resultado_json = j, resumo_saude = p_resumo,
             latencia_gateway_ms = (j->'rede'->>'latencia_gateway_ms')::numeric,
             latencia_internet_ms = (j->'rede'->>'latencia_dns_ms')::numeric,
             latencia_nuvem_ms = (j->'rede'->>'latencia_nuvem_ms')::numeric,
             perda_pacotes_pct = (j->'rede'->>'perda_pacotes_pct')::numeric
       WHERE id = c.diagnostico_id;
    ELSE
      UPDATE public.agente_diagnosticos SET status = v_status, concluido_em = now(), updated_at = now(),
             mensagem_erro = coalesce(NULLIF(left(j->>'mensagem', 500), ''), 'Não foi possível concluir o diagnóstico.')
       WHERE id = c.diagnostico_id AND status IN ('executando', 'timeout', 'erro');
    END IF;
  ELSIF c.diagnostico_id IS NOT NULL AND c.tipo = 'RESTART_SERVICE' THEN
    PERFORM public._agente_acoes(c.diagnostico_id);
    v_final := NULLIF(j->>'status_final', '');
    IF v_status = 'executado' AND v_final IS NOT NULL THEN
      -- Reflete o serviço restaurado no relatório aberto, sem esperar um novo diagnóstico.
      UPDATE public.agente_diagnosticos g SET updated_at = now(),
             resultado_json = jsonb_set(g.resultado_json, '{servicos}', coalesce((
               SELECT jsonb_agg(CASE WHEN s->>'nome_tecnico' = c.payload->>'servico'
                                     THEN s || jsonb_build_object('status', v_final) ELSE s END)
                 FROM jsonb_array_elements(g.resultado_json->'servicos') s), '[]'::jsonb))
       WHERE g.id = c.diagnostico_id AND jsonb_typeof(g.resultado_json->'servicos') = 'array'
      RETURNING g.resultado_json INTO v_resultado;
    END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'aplicado', true, 'tipo', c.tipo, 'status', v_status,
                            'diagnostico_id', c.diagnostico_id, 'resultado', v_resultado);
END $$;

-- Recalcula a faixa de saúde depois que um serviço foi restaurado.
CREATE OR REPLACE FUNCTION public.agente_hub_diagnostico_resumo(p_segredo text, p_diagnostico uuid, p_resumo text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public._agente_exigir_servidor(p_segredo);
  IF p_resumo NOT IN ('saudavel', 'atencao', 'critico') THEN RAISE EXCEPTION 'Resumo inválido.'; END IF;
  UPDATE public.agente_diagnosticos SET resumo_saude = p_resumo, updated_at = now()
   WHERE id = p_diagnostico AND status = 'concluido';
  RETURN FOUND;
END $$;

-- ------------------------------------------------------------
-- 10) Quem pode chamar cada procedure
-- ------------------------------------------------------------
REVOKE ALL ON FUNCTION
  public.agente_visivel(uuid), public.agente_tem_tela(text), public._agente_exigir(uuid, text),
  public._agente_exigir_servidor(text), public._agente_status(public.agente_dispositivos),
  public.agente_dispositivo_proteger(), public._agente_ip(), public._agente_servico_liberado(jsonb, text, text),
  public._agente_vencer(uuid), public._agente_acoes(uuid),
  public._agente_enfileirar(public.agente_dispositivos, text, jsonb, uuid, text, boolean),
  public._agente_roteiro(public.agente_dispositivos),
  public.fn_lista_agente_dispositivos(), public.fn_lista_agente_diagnosticos(), public.fn_lista_agente_comandos(),
  public.agente_token_gerar(uuid), public.agente_diagnostico_criar(uuid, text, uuid, boolean, boolean),
  public.agente_diagnostico_revogar(uuid), public.agente_servico_reiniciar(uuid, text, uuid, boolean),
  public.obter_diagnostico_publico(uuid), public.iniciar_diagnostico_publico(uuid), public.solicitar_autocura_publica(uuid, text),
  public.agente_hub_autenticar(text, text), public.agente_hub_heartbeat(text, uuid, jsonb),
  public.agente_hub_comandos_reservar(text, uuid, uuid, boolean),
  public.agente_hub_comando_concluir(text, uuid, text, jsonb, text), public.agente_hub_diagnostico_resumo(text, uuid, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.agente_visivel(uuid), public.agente_tem_tela(text),
  public.fn_lista_agente_dispositivos(), public.fn_lista_agente_diagnosticos(), public.fn_lista_agente_comandos(),
  public.agente_token_gerar(uuid), public.agente_diagnostico_criar(uuid, text, uuid, boolean, boolean),
  public.agente_diagnostico_revogar(uuid), public.agente_servico_reiniciar(uuid, text, uuid, boolean)
TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.obter_diagnostico_publico(uuid), public.iniciar_diagnostico_publico(uuid),
  public.solicitar_autocura_publica(uuid, text)
TO anon, authenticated, service_role;

-- Chamadas do servidor chegam sem sessão de usuário; a chave privada é conferida dentro de cada uma.
GRANT EXECUTE ON FUNCTION public.agente_hub_autenticar(text, text), public.agente_hub_heartbeat(text, uuid, jsonb),
  public.agente_hub_comandos_reservar(text, uuid, uuid, boolean),
  public.agente_hub_comando_concluir(text, uuid, text, jsonb, text), public.agente_hub_diagnostico_resumo(text, uuid, text)
TO anon, authenticated, service_role;

-- ------------------------------------------------------------
-- 11) Tempo real: diagnósticos e comandos. Os agentes ficam de fora de propósito:
--     cada sinal de vida avisaria todas as telas abertas; a lista de agentes é atualizada por consulta.
-- ------------------------------------------------------------
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.agente_diagnosticos;
EXCEPTION WHEN others THEN NULL; END $$;
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.agente_comandos;
EXCEPTION WHEN others THEN NULL; END $$;

-- ------------------------------------------------------------
-- 12) Função "Agentes", aba dentro de Atendimentos: os perfis herdam o que já têm em Atendimentos.
--     Não duplica o item nem mexe em permissões já ajustadas em Perfil de Acesso.
--     Reiniciar serviço e gerar a chave do agente exigem "Alterar" na tela Agentes.
-- ------------------------------------------------------------
DO $$
DECLARE v_col text; v_id text; v_pai uuid;
BEGIN
  SELECT id INTO v_pai FROM public.funcoes WHERE path = '/atendimentos' AND funcoes_pai_id IS NULL LIMIT 1;
  IF NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/agentes') THEN
    INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
    VALUES ('Agentes', '/agentes', 'server-cog', true,
            coalesce((SELECT ordem + 1 FROM public.funcoes WHERE path = '/atendimentos' LIMIT 1), 60), true, v_pai);
  END IF;
  -- Instalação anterior deixou Agentes solto no menu lateral: passa para dentro de Atendimentos.
  UPDATE public.funcoes SET funcoes_pai_id = v_pai
   WHERE path = '/agentes' AND funcoes_pai_id IS NULL AND v_pai IS NOT NULL;
  SELECT id::text INTO v_id FROM public.funcoes WHERE path = '/agentes' LIMIT 1;
  SELECT CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                            WHERE table_schema = 'public' AND table_name = 'menu' AND column_name = 'funcoes_id')
              THEN 'funcoes_id' ELSE 'funcao_id' END INTO v_col;
  EXECUTE format($q$
    INSERT INTO public.menu (perfil_id, %1$I, can_read, can_create, can_update, can_delete)
    SELECT m.perfil_id, f.id, m.can_read, m.can_create, m.can_update, m.can_delete
      FROM public.menu m
      JOIN public.funcoes p ON p.id = m.%1$I AND p.path = '/atendimentos'
     CROSS JOIN (SELECT id FROM public.funcoes WHERE id::text = $1) f
     WHERE NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.%1$I = f.id)
  $q$, v_col) USING v_id;
END $$;

COMMIT;
NOTIFY pgrst, 'reload schema';
