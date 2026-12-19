-- =====================================================================
-- ConectCon HUB — Perfil gestor: relatórios da empresa travados no banco + Radar de Leads (SDR)
-- Rode inteiro no SQL Editor, DEPOIS de conectcon-perfil-gestor.sql e dos scripts do Financeiro e do SDR.
-- Idempotente: pode rodar mais de uma vez. Não apaga registros.
--
-- Usa a mesma chave do Perfil de Acesso (perfil.is_gestor). Master sempre vê tudo.
-- Automações do servidor (régua, abordagem automática, webhooks) não são afetadas.
--
-- 1) RELATÓRIOS DA EMPRESA (Board, Cockpit de KPIs, Cobertura da recorrência, DRE Gerencial)
--    Antes a trava era só da tela: qualquer usuário logado conseguia pedir os números ao banco.
--    Agora as consultas desses relatórios só respondem a perfis de gestão:
--      fn_financeiro_titulos_periodo, fn_financeiro_titulos_itens_periodo, fn_financeiro_recorrencia_mensal.
--    As duas consultas que a tela Financeiro também usa (fluxo de caixa e controller) respondem
--    à gestão OU a quem tem leitura em alguma tela do Financeiro — o trabalho do Financeiro não muda.
--    O script ajusta as funções que estão no banco sem trocar o restante do texto delas.
--    Se um script antigo dessas funções for rodado de novo, rode este em seguida.
--
-- 2) RADAR DE LEADS (SDR)
--    Cada lead passa a ter responsável. Quem não é gestor vê e altera só os leads sob sua
--    responsabilidade; o lead que ele coloca na fila já nasce com ele. A gestão vê todos e escolhe
--    o responsável. Leads sem responsável (os que já existem e os da busca automática) ficam só com a gestão.
--    Só a gestão altera a sequência de abordagem e as configurações do SDR.
-- =====================================================================
BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.app_ve_tudo()') IS NULL OR to_regprocedure('public.app_meu_usuario_id()') IS NULL THEN
    RAISE EXCEPTION 'Rode antes o script conectcon-perfil-gestor.sql.';
  END IF;
  IF to_regprocedure('public.fin_rpc_empresa(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Rode antes o script conectcon-financeiro-procedures-seguranca.sql.';
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 1) Relatórios da empresa
-- ---------------------------------------------------------------------
-- Leitura em alguma tela do Financeiro (perfil do usuário logado).
CREATE OR REPLACE FUNCTION public.fin_perfil_le_financeiro()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1
      FROM public.usuarios u
      JOIN public.menu m ON m.perfil_id = u.perfil_id AND m.can_read IS TRUE
      JOIN public.funcoes f ON f.id = m.funcoes_id
     WHERE (u.id::text = auth.uid()::text
            OR to_jsonb(u) ->> 'auth_user_id' = auth.uid()::text
            OR lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')))
       AND (f.path = '/financeiro' OR f.path LIKE '/financeiro/%')
       AND f.status IS DISTINCT FROM false);
$$;
REVOKE ALL ON FUNCTION public.fin_perfil_le_financeiro() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fin_perfil_le_financeiro() TO authenticated;

-- Empresa autorizada para os relatórios da empresa inteira: só perfis de gestão.
CREATE OR REPLACE FUNCTION public.fin_rpc_empresa_gestao(p_empresa_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN auth.uid() IS NOT NULL AND public.app_ve_tudo() THEN public.fin_rpc_empresa(p_empresa_id) END;
$$;
-- Empresa autorizada para as consultas que a tela Financeiro divide com o Board.
CREATE OR REPLACE FUNCTION public.fin_rpc_empresa_financeiro(p_empresa_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN auth.uid() IS NOT NULL AND (public.app_ve_tudo() OR public.fin_perfil_le_financeiro())
              THEN public.fin_rpc_empresa(p_empresa_id) END;
$$;
REVOKE ALL ON FUNCTION public.fin_rpc_empresa_gestao(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fin_rpc_empresa_financeiro(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fin_rpc_empresa_gestao(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fin_rpc_empresa_financeiro(uuid) TO authenticated;

-- Troca apenas o guardião de empresa dentro das funções instaladas (todas as assinaturas).
DO $$
DECLARE r record; fonte text; nova text; n int := 0;
  selecao_controller CONSTANT text := 'v_empresa := COALESCE(p_empresa_id, public.app_usuario_empresa_id());';
BEGIN
  FOR r IN
    SELECT p.oid, p.proname, pg_get_function_identity_arguments(p.oid) AS argumentos,
           CASE WHEN p.proname IN ('fn_financeiro_fluxo_caixa', 'fn_financeiro_controller')
                THEN 'public.fin_rpc_empresa_financeiro(' ELSE 'public.fin_rpc_empresa_gestao(' END AS guardiao
      FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
     WHERE s.nspname = 'public'
       AND p.proname IN ('fn_financeiro_titulos_periodo', 'fn_financeiro_recorrencia_mensal',
                         'fn_financeiro_fluxo_caixa', 'fn_financeiro_controller')
  LOOP
    fonte := pg_get_functiondef(r.oid);
    -- Versão confirmada no banco do usuário: altera só a seleção da empresa,
    -- preservando retorno, filtros de status e janela de pagos de 24 meses.
    IF r.proname = 'fn_financeiro_controller'
       AND r.argumentos = 'p_empresa_id uuid'
       AND position(selecao_controller in fonte) > 0 THEN
      nova := replace(fonte, selecao_controller,
                      'v_empresa := public.fin_rpc_empresa_financeiro(p_empresa_id);');
      EXECUTE nova;
      n := n + 1;
      CONTINUE;
    END IF;
    IF fonte !~ '(public\.)?fin_rpc_empresa\(' THEN
      IF position(r.guardiao in fonte) = 0 THEN
        RAISE EXCEPTION 'A função % está diferente do esperado: envie a definição dela para adaptar sem sobrescrever.', r.proname;
      END IF;
      CONTINUE; -- já ajustada
    END IF;
    nova := regexp_replace(fonte, '(public\.)?fin_rpc_empresa\(', r.guardiao, 'g');
    EXECUTE nova;
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'Relatórios: % função(ões) ajustada(s).', n;
END $$;

-- ---------------------------------------------------------------------
-- 2) Radar de Leads (SDR)
-- ---------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.sdr_leads') IS NULL THEN
    RAISE EXCEPTION 'Rode antes os scripts do Radar de Leads (atendeai-sdr-radar_v2.sql, abordagem e transbordo).';
  END IF;
END $$;

ALTER TABLE public.sdr_leads ADD COLUMN IF NOT EXISTS responsavel_id uuid;
ALTER TABLE public.sdr_leads ADD COLUMN IF NOT EXISTS criado_por uuid;
COMMENT ON COLUMN public.sdr_leads.responsavel_id IS 'Quem trabalha o lead. Vazio = só a gestão vê, até escolher um responsável.';
COMMENT ON COLUMN public.sdr_leads.criado_por IS 'Quem colocou o lead na fila (preenchido pelo banco).';
CREATE INDEX IF NOT EXISTS sdr_leads_empresa_responsavel ON public.sdr_leads (empresa_id, responsavel_id);

-- Autoria e responsável definidos pelo banco, nunca pelo navegador.
CREATE OR REPLACE FUNCTION public.sdr_lead_autoria()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_eu uuid; v_tudo boolean;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF; -- automações do servidor
  v_eu := public.app_meu_usuario_id();
  v_tudo := public.app_ve_tudo();
  IF TG_OP = 'INSERT' THEN
    NEW.criado_por := v_eu;
    IF NOT v_tudo THEN NEW.responsavel_id := v_eu; END IF;
    RETURN NEW;
  END IF;
  NEW.criado_por := OLD.criado_por;
  IF NEW.responsavel_id IS DISTINCT FROM OLD.responsavel_id THEN
    IF NOT v_tudo THEN
      RAISE EXCEPTION 'Somente um perfil de gestão pode trocar o responsável do lead.' USING ERRCODE = '42501';
    END IF;
    IF NEW.responsavel_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.usuarios u WHERE u.id = NEW.responsavel_id AND u.empresa_id = NEW.empresa_id) THEN
      RAISE EXCEPTION 'O responsável precisa ser um usuário desta empresa.' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_sdr_lead_autoria ON public.sdr_leads;
CREATE TRIGGER trg_sdr_lead_autoria BEFORE INSERT OR UPDATE ON public.sdr_leads
  FOR EACH ROW EXECUTE FUNCTION public.sdr_lead_autoria();

-- Política restritiva: soma-se (AND) à política da empresa que já existe.
DROP POLICY IF EXISTS sdr_leads_escopo_gestor ON public.sdr_leads;
CREATE POLICY sdr_leads_escopo_gestor ON public.sdr_leads AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.app_ve_tudo()) OR responsavel_id = (SELECT public.app_meu_usuario_id()))
  WITH CHECK ((SELECT public.app_ve_tudo()) OR responsavel_id = (SELECT public.app_meu_usuario_id()));

-- Sequência de abordagem e configurações: todos leem, só a gestão altera.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sdr_cadencia_config', 'sdr_config'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_gestor_ins', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_gestor_upd', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_gestor_del', t);
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.app_ve_tudo()))', t || '_gestor_ins', t);
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.app_ve_tudo())) WITH CHECK ((SELECT public.app_ve_tudo()))', t || '_gestor_upd', t);
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.app_ve_tudo()))', t || '_gestor_del', t);
  END LOOP;
END $$;

-- Coloca empresas na fila sem duplicar: o que já está na fila (mesmo com outro responsável) é só contado.
CREATE OR REPLACE FUNCTION public.sdr_leads_adicionar(p_empresa_id uuid, p_leads jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_total int; v_novos int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sessão expirada'; END IF;
  IF p_empresa_id IS NULL OR NOT (p_empresa_id = ANY (public.app_empresas_leitura())
       OR p_empresa_id::text = public.app_usuario_empresa_id()::text) THEN
    RAISE EXCEPTION 'Empresa não autorizada.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_leads) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Lista de leads inválida.'; END IF;
  v_total := jsonb_array_length(p_leads);
  IF v_total > 200 THEN RAISE EXCEPTION 'Envie no máximo 200 empresas por vez.'; END IF;

  WITH novos AS (
    INSERT INTO public.sdr_leads (empresa_id, nome, segmento, telefone, whatsapp, email, site, endereco, cidade, uf, origem, origem_ref, status)
    SELECT p_empresa_id, left(x.nome, 300), x.segmento, x.telefone, x.whatsapp, x.email, x.site, x.endereco, x.cidade, x.uf,
           'radar', x.origem_ref, 'novo'
      FROM jsonb_to_recordset(p_leads) AS x(nome text, segmento text, telefone text, whatsapp text, email text,
                                            site text, endereco text, cidade text, uf text, origem_ref text)
     WHERE coalesce(trim(x.nome), '') <> '' AND coalesce(x.origem_ref, '') <> ''
    ON CONFLICT (empresa_id, origem_ref) WHERE origem_ref IS NOT NULL DO NOTHING
    RETURNING 1)
  SELECT count(*) INTO v_novos FROM novos;
  RETURN jsonb_build_object('adicionados', v_novos, 'ja_na_fila', v_total - v_novos);
END $$;
REVOKE ALL ON FUNCTION public.sdr_leads_adicionar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sdr_leads_adicionar(uuid, jsonb) TO authenticated;

-- Enviar ao CRM: só quem enxerga o lead. Ajusta a função instalada sem trocar o restante.
DO $$
DECLARE fonte text;
  alvo constant text := 'SELECT * INTO l FROM public.sdr_leads WHERE id = p_lead;';
  trava constant text := ' IF l.id IS NOT NULL AND NOT (public.app_ve_tudo() OR l.responsavel_id = public.app_meu_usuario_id()) THEN RAISE EXCEPTION ''lead nao encontrado''; END IF; -- escopo do perfil gestor';
BEGIN
  IF to_regprocedure('public.sdr_converter_lead(uuid)') IS NULL THEN
    RAISE NOTICE 'sdr_converter_lead não instalada: nada a ajustar.'; RETURN;
  END IF;
  fonte := pg_get_functiondef('public.sdr_converter_lead(uuid)'::regprocedure);
  IF position('escopo do perfil gestor' in fonte) > 0 THEN RETURN; END IF;
  IF position(alvo in fonte) = 0 THEN
    RAISE EXCEPTION 'sdr_converter_lead está diferente do esperado: envie a definição dela para adaptar sem sobrescrever.';
  END IF;
  EXECUTE replace(fonte, alvo, alvo || trava);
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Conferência: perfis sem a chave de gestão (deixam de ver os relatórios da empresa e os leads dos colegas)
-- e quantos leads estão sem responsável, aguardando a gestão distribuir.
SELECT p.descricao AS perfil, p.is_gestor AS gestor,
       (SELECT count(*) FROM public.usuarios u WHERE u.perfil_id = p.id) AS usuarios,
       (SELECT count(*) FROM public.sdr_leads l WHERE l.responsavel_id IS NULL) AS leads_sem_responsavel
  FROM public.perfil p
 WHERE coalesce(p.ordem, 1) > 0
 ORDER BY p.is_gestor DESC, p.descricao;
