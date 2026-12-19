-- ConectCon HUB — Chat do site atendido pelos Fluxos automáticos
-- O visitante do site passa pelo fluxo escolhido na instância de chat (menus, perguntas, IA)
-- antes de entrar na fila da equipe, pelo mesmo motor usado no WhatsApp.
-- Reaplicável: pode rodar por cima das versões anteriores do widget. Com a triagem desligada
-- (padrão), o chat continua indo direto para a equipe, como antes.
-- Rode inteiro no SQL Editor, depois de atendeai-widget-chat-v2.sql e dos scripts dos Fluxos.
BEGIN;

ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS remetente_tipo text;
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS tipo_midia text;
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS direcao text;
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS tipo text;
-- Conversa em triagem nasce sem departamento; o fluxo define o quadro.
ALTER TABLE public.atendimentos ALTER COLUMN kanban_nome_id DROP NOT NULL;

-- Fluxo que atende o chat do site: só vale com a triagem ligada e um fluxo da mesma empresa.
CREATE OR REPLACE FUNCTION public._widget_fluxo_id(p_instancia uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT f.id
    FROM public.empresas_instancias i
    JOIN public.fluxos_atendimento f
      ON f.empresa_id = i.empresa_id AND f.id::text = i.widget_config->>'fluxo_id'
   WHERE i.id = p_instancia AND i.tipo = 'chat'
     AND coalesce(i.widget_config->>'usar_fluxo', '') = 'true';
$$;
REVOKE ALL ON FUNCTION public._widget_fluxo_id(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._widget_encerrado(p_atendimento uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.atendimentos a
     WHERE a.id = p_atendimento
       AND (nullif(to_jsonb(a)->>'encerrado_em', '') IS NOT NULL
            OR EXISTS (SELECT 1 FROM public.kanban_etapas e
                        WHERE e.id::text = to_jsonb(a)->>'kanban_etapa_id' AND e.is_default_encerrado IS TRUE)));
$$;
REVOKE ALL ON FUNCTION public._widget_encerrado(uuid) FROM PUBLIC, anon, authenticated;

-- Configuração pública: só o visual; nunca expõe o fluxo nem o quadro escolhidos.
CREATE OR REPLACE FUNCTION public.widget_config_publica(p_instancia uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('nome', i.nome, 'config',
           (coalesce(i.widget_config, '{}'::jsonb) - 'fluxo_id' - 'kanban_id' - 'usar_fluxo')
           || jsonb_build_object('robo', public._widget_fluxo_id(i.id) IS NOT NULL))
    FROM public.empresas_instancias i
   WHERE i.id = p_instancia AND i.tipo = 'chat' AND COALESCE(i.status, true) = true;
$$;

-- Inicia (ou retoma) a conversa do visitante. Retorna o id do atendimento.
CREATE OR REPLACE FUNCTION public.widget_iniciar(p_instancia uuid, p_sessao text, p_nome text, p_telefone text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_inst record; v_pessoa uuid; v_at uuid; v_kanban uuid; v_robo boolean;
BEGIN
  IF length(coalesce(p_sessao,'')) < 20 THEN RAISE EXCEPTION 'Sessão inválida'; END IF;
  SELECT * INTO v_inst FROM public.empresas_instancias WHERE id = p_instancia AND tipo = 'chat';
  IF NOT FOUND THEN RAISE EXCEPTION 'Instância não encontrada'; END IF;
  v_robo := public._widget_fluxo_id(p_instancia) IS NOT NULL;

  -- Com a triagem ligada, uma conversa encerrada pelo fluxo não é reaberta: o visitante começa outra.
  SELECT a.id INTO v_at FROM public.atendimentos a
   WHERE a.widget_sessao = p_sessao AND a.instancia_id = p_instancia
     AND (NOT v_robo OR NOT public._widget_encerrado(a.id))
   ORDER BY a.created_at DESC LIMIT 1;
  IF v_at IS NOT NULL THEN RETURN v_at; END IF;

  IF coalesce(p_telefone,'') <> '' THEN
    SELECT id INTO v_pessoa FROM public.pessoas
     WHERE empresa_id = v_inst.empresa_id AND regexp_replace(telefone,'\D','','g') = regexp_replace(p_telefone,'\D','','g')
     LIMIT 1;
  END IF;
  IF v_pessoa IS NULL THEN
    INSERT INTO public.pessoas(nome, telefone, empresa_id, status)
    VALUES (left(coalesce(nullif(trim(p_nome),''),'Visitante do site'),120), nullif(regexp_replace(coalesce(p_telefone,''),'\D','','g'),''), v_inst.empresa_id, true)
    RETURNING id INTO v_pessoa;
  END IF;

  IF v_robo THEN
    -- Triagem: sem departamento e com o robô, até o fluxo transferir para a equipe.
    INSERT INTO public.atendimentos(pessoas_id, instancia_id, empresa_id, kanban_nome_id, modo_atendimento, widget_sessao, canal)
    VALUES (v_pessoa, p_instancia, v_inst.empresa_id, NULL, 'IA', p_sessao, 'chat_web')
    RETURNING id INTO v_at;
    RETURN v_at;
  END IF;

  v_kanban := nullif(v_inst.widget_config->>'kanban_id','')::uuid;
  IF v_kanban IS NULL THEN
    SELECT id INTO v_kanban FROM public.kanban_nome WHERE empresa_id = v_inst.empresa_id ORDER BY created_at LIMIT 1;
  END IF;

  INSERT INTO public.atendimentos(pessoas_id, instancia_id, empresa_id, kanban_nome_id, modo_atendimento, widget_sessao, canal)
  VALUES (v_pessoa, p_instancia, v_inst.empresa_id, v_kanban, 'Humano', p_sessao, 'chat_web')
  RETURNING id INTO v_at;
  RETURN v_at;
END $$;

-- Grava a mensagem do visitante com as regras da conversa. Único ponto de gravação, usado pelo
-- servidor (widget_fluxo_receber) e pelo envio direto (widget_enviar), para nenhum caminho pular as regras.
-- Devolve 'ok', 'encerrada' ou 'limite'.
CREATE OR REPLACE FUNCTION public._widget_registrar(p_sessao text, p_atendimento uuid, p_texto text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_at public.atendimentos%ROWTYPE; v_txt text := left(trim(coalesce(p_texto,'')), 4000);
BEGIN
  IF length(coalesce(p_sessao,'')) < 20 THEN RAISE EXCEPTION 'Sessão inválida'; END IF;
  SELECT * INTO v_at FROM public.atendimentos WHERE id = p_atendimento AND widget_sessao = p_sessao FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conversa não encontrada'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.empresas_instancias i WHERE i.id = v_at.instancia_id AND i.tipo = 'chat') THEN
    RAISE EXCEPTION 'Instância não encontrada';
  END IF;

  -- Com a triagem ligada, conversa encerrada não recebe mensagem: o visitante começa outra.
  IF public._widget_fluxo_id(v_at.instancia_id) IS NOT NULL AND public._widget_encerrado(v_at.id) THEN
    RETURN 'encerrada';
  END IF;

  -- Freio contra abuso: no máximo 20 mensagens do visitante por minuto na mesma conversa.
  IF (SELECT count(*) FROM public.atendimentos_mensagem m
       WHERE m.atendimento_id = v_at.id AND m.remetente_tipo = 'cliente'
         AND m.created_at > now() - interval '1 minute') >= 20 THEN
    RETURN 'limite';
  END IF;

  IF v_txt <> '' THEN
    INSERT INTO public.atendimentos_mensagem(atendimento_id, mensagem, tipo, tipo_midia, direcao, remetente_tipo, empresa_id, instancia_id)
    VALUES (v_at.id, v_txt, 'texto', 'texto', 'entrada', 'cliente', v_at.empresa_id, v_at.instancia_id);
    PERFORM public._fluxo_upd('atendimentos', v_at.id, jsonb_build_object('dt_ultimo_whatsapp', now(), 'updated_at', now()));
  END IF;
  RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public._widget_registrar(text, uuid, text) FROM PUBLIC, anon, authenticated;

-- Envio direto do visitante (caminho de reserva do chat): mesmas regras do servidor.
CREATE OR REPLACE FUNCTION public.widget_enviar(p_sessao text, p_atendimento uuid, p_texto text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_res text;
BEGIN
  v_res := public._widget_registrar(p_sessao, p_atendimento, p_texto);
  IF v_res = 'encerrada' THEN RAISE EXCEPTION 'Conversa encerrada'; END IF;
  IF v_res = 'limite' THEN RAISE EXCEPTION 'Muitas mensagens em pouco tempo'; END IF;
END $$;

-- O chat consulta se a conversa foi encerrada (pelo fluxo ou pela equipe) para avisar o visitante.
CREATE OR REPLACE FUNCTION public.widget_status(p_sessao text, p_atendimento uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('encerrada',
           public._widget_fluxo_id(a.instancia_id) IS NOT NULL AND public._widget_encerrado(a.id))
    FROM public.atendimentos a
   WHERE a.id = p_atendimento AND a.widget_sessao = p_sessao AND length(coalesce(p_sessao,'')) >= 20;
$$;

-- Mensagem do visitante vinda do servidor do sistema: grava e devolve o ponto do fluxo.
-- Só o servidor chama (segredo conferido); a chave de recebimento da instância nunca vai ao navegador.
CREATE OR REPLACE FUNCTION public.widget_fluxo_receber(p_segredo text, p_sessao text, p_atendimento uuid, p_texto text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_at public.atendimentos%ROWTYPE; v_inst public.empresas_instancias%ROWTYPE;
  v_exec public.fluxos_execucoes%ROWTYPE; v_fluxo public.fluxos_atendimento%ROWTYPE;
  v_cfg uuid; v_txt text := left(trim(coalesce(p_texto,'')), 4000); v_humano boolean := false;
  v_nome text; v_fone text; v_token text; v_res text;
BEGIN
  IF p_segredo IS NULL OR p_segredo IS DISTINCT FROM (SELECT valor FROM public.cond_interfone_segredo WHERE id = 1) THEN
    RAISE EXCEPTION 'Não autorizado';
  END IF;
  v_res := public._widget_registrar(p_sessao, p_atendimento, p_texto);
  IF v_res = 'encerrada' THEN RETURN jsonb_build_object('encerrada', true); END IF;
  IF v_res = 'limite' THEN RETURN jsonb_build_object('limite', true); END IF;

  SELECT * INTO v_at FROM public.atendimentos WHERE id = p_atendimento;
  SELECT * INTO v_inst FROM public.empresas_instancias WHERE id = v_at.instancia_id;
  v_cfg := public._widget_fluxo_id(v_inst.id);

  SELECT * INTO v_exec FROM public.fluxos_execucoes
   WHERE atendimento_id = v_at.id ORDER BY created_at DESC LIMIT 1;

  IF v_cfg IS NULL THEN
    -- Triagem desligada com conversa em andamento no robô: entrega à equipe para ninguém ficar sem resposta.
    UPDATE public.fluxos_execucoes SET status = 'transbordo', updated_at = now()
     WHERE atendimento_id = v_at.id AND status IN ('ativo','aguardando');
    IF coalesce(to_jsonb(v_at)->>'modo_atendimento','') = 'IA' THEN
      PERFORM public._fluxo_upd('atendimentos', v_at.id, jsonb_build_object('modo_atendimento', 'Humano', 'modo', 'Humano'));
    END IF;
    RETURN jsonb_build_object('atendimento_id', v_at.id, 'fluxo', NULL, 'execucao', NULL);
  END IF;

  -- Atendente humano já respondeu e a conversa não foi devolvida à IA: robô fica desligado
  v_humano := coalesce(to_jsonb(v_at)->>'modo_atendimento','') <> 'IA' AND EXISTS (
    SELECT 1 FROM public.atendimentos_mensagem m
     WHERE m.atendimento_id = v_at.id AND (to_jsonb(m)->>'usuario_id') IS NOT NULL
       AND coalesce((to_jsonb(m)->>'msg_interna')::boolean, false) = false);

  -- #inicio / #menu devolve a conversa ao robô mesmo depois que um atendente assumiu.
  IF (v_humano OR v_exec.status IN ('transbordo','finalizado')) AND lower(v_txt) ~ '(^|\s)#?(inicio|início|menu|comecar|começar|reiniciar|voltar)(\s|$)'
     AND (position('#' in v_txt) > 0 OR lower(v_txt) ~ '^#?(inicio|início|menu|comecar|começar|reiniciar|voltar)$') THEN
    v_humano := false;
    PERFORM public._fluxo_upd('atendimentos', v_at.id, jsonb_build_object('modo_atendimento', 'IA'));
    UPDATE public.fluxos_execucoes SET status = 'finalizado' WHERE atendimento_id = v_at.id AND status IN ('ativo','aguardando');
    v_exec := NULL;
  END IF;

  IF v_humano THEN
    v_exec := NULL;
  ELSIF v_exec.id IS NOT NULL AND v_exec.status IN ('ativo','aguardando') THEN
    -- Abertura do chat sem texto não responde por cima de uma pergunta em aberto.
    IF v_txt <> '' THEN
      SELECT * INTO v_fluxo FROM public.fluxos_atendimento WHERE id = v_exec.fluxo_id AND empresa_id = v_at.empresa_id;
    END IF;
  ELSIF v_exec.id IS NULL THEN
    SELECT * INTO v_fluxo FROM public.fluxos_atendimento WHERE id = v_cfg;
  END IF;

  IF v_fluxo.id IS NOT NULL THEN
    v_token := to_jsonb(v_inst)->>'webhook_token';
    IF length(coalesce(v_token,'')) < 20 THEN
      v_token := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
      UPDATE public.empresas_instancias SET webhook_token = v_token WHERE id = v_inst.id;
    END IF;
  END IF;
  SELECT p.nome, regexp_replace(coalesce(p.telefone,''),'\D','','g') INTO v_nome, v_fone
    FROM public.pessoas p WHERE p.id = v_at.pessoas_id;

  RETURN jsonb_build_object(
    'atendimento_id', v_at.id,
    'telefone', coalesce(v_fone, ''),
    'nome', coalesce(v_nome, ''),
    'protocolo', (SELECT to_jsonb(a)->>'protocolo' FROM public.atendimentos a WHERE a.id = v_at.id),
    'token', v_token,
    'instancia', jsonb_build_object('id', v_inst.id, 'tipo', 'chat', 'nome', v_inst.nome),
    'fluxo', CASE WHEN v_fluxo.id IS NULL THEN NULL ELSE jsonb_build_object('id', v_fluxo.id, 'nos', v_fluxo.nos, 'conexoes', v_fluxo.conexoes) END,
    'execucao', CASE WHEN v_exec.id IS NULL OR v_fluxo.id IS NULL THEN NULL
       ELSE jsonb_build_object('id', v_exec.id, 'no_atual', v_exec.no_atual, 'variaveis', v_exec.variaveis, 'status', v_exec.status) END
  );
END $$;

-- Visitante lê o histórico (sem notas internas nem mensagens apagadas).
-- Respostas do robô e da equipe ficam do lado da empresa; só o que o visitante escreveu fica do lado dele.
CREATE OR REPLACE FUNCTION public.widget_mensagens(p_sessao text, p_atendimento uuid)
RETURNS TABLE(id uuid, mensagem text, from_me boolean, tipo text, midia_url text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.id, m.mensagem,
         CASE WHEN coalesce(to_jsonb(m)->>'remetente_tipo','') <> ''
              THEN lower(to_jsonb(m)->>'remetente_tipo') NOT IN ('cliente','contato')
              ELSE (m.usuario_id IS NOT NULL OR lower(coalesce(to_jsonb(m)->>'direcao','')) IN ('saida','out')) END AS from_me,
         coalesce(nullif(to_jsonb(m)->>'tipo_midia',''), to_jsonb(m)->>'tipo') AS tipo,
         m.midia_url, m.created_at
  FROM public.atendimentos_mensagem m
  JOIN public.atendimentos a ON a.id = m.atendimento_id
  WHERE a.id = p_atendimento AND a.widget_sessao = p_sessao
    AND coalesce(m.msg_interna,false) = false
    AND coalesce(m.oculta_para_atendente,false) = false
  ORDER BY m.created_at;
$$;

REVOKE ALL ON FUNCTION public.widget_fluxo_receber(text, text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.widget_fluxo_receber(text, text, uuid, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.widget_config_publica(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.widget_iniciar(uuid, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.widget_mensagens(text, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.widget_enviar(text, uuid, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.widget_status(text, uuid) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
