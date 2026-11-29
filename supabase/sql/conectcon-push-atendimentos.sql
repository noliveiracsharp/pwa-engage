-- ConectCon HUB — Push dos Atendimentos (WhatsApp) com o app fechado.
-- Idempotente. Rode no SQL Editor (depende de conectcon-push-notificacoes.sql).
-- 1) Mensagem do cliente: avisa o atendente responsável; sem responsável, a equipe do quadro.
-- 2) Chamado entrou na fila (humano, sem responsável, aberto): avisa a equipe do quadro.

-- Usuários (id de login) com acesso ao quadro do Kanban; sem quadro, os Master da mesma empresa.
CREATE OR REPLACE FUNCTION public.push_atend_equipe(p_kanban text, p_empresa text)
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(array_agg(DISTINCT x), '{}') FROM (
    SELECT COALESCE(NULLIF(to_jsonb(u)->>'auth_user_id', ''), u.id::text)::uuid AS x
      FROM public.usuarios u
      JOIN public.perfil_kanban pk ON pk.perfil_id::text = u.perfil_id::text
     WHERE p_kanban IS NOT NULL AND pk.kanban_nome_id::text = p_kanban
       AND COALESCE(to_jsonb(u)->>'status', 'true') NOT IN ('false', 'inativo', 'Inativo')
    UNION
    SELECT COALESCE(NULLIF(to_jsonb(u)->>'auth_user_id', ''), u.id::text)::uuid
      FROM public.usuarios u JOIN public.perfil p ON p.id = u.perfil_id
     WHERE p_kanban IS NULL AND p_empresa IS NOT NULL
       AND to_jsonb(p)->>'ordem' = '0'
       AND to_jsonb(u)->>'empresa_id' = p_empresa
  ) s WHERE x IS NOT NULL
$$;
REVOKE ALL ON FUNCTION public.push_atend_equipe(text, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.push_atend_usuario(p_id text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(NULLIF(to_jsonb(u)->>'auth_user_id', ''), u.id::text)::uuid
    FROM public.usuarios u WHERE u.id::text = p_id LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.push_atend_usuario(text) FROM PUBLIC;

-- 1) Mensagem do cliente
CREATE OR REPLACE FUNCTION public.push_trg_atendimento_msg() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m jsonb := to_jsonb(NEW); a jsonb; v_at text; v_resp text; v_nome text; v_txt text; v_dest uuid[];
BEGIN
  IF lower(COALESCE(m->>'remetente_tipo', '')) <> 'cliente' THEN RETURN NEW; END IF;
  IF COALESCE(m->>'msg_interna', m->>'interna', 'false') = 'true' THEN RETURN NEW; END IF;
  v_at := COALESCE(m->>'atendimento_id', m->>'atendimentos_id');
  IF v_at IS NULL THEN RETURN NEW; END IF;
  SELECT to_jsonb(t) INTO a FROM public.atendimentos t WHERE t.id::text = v_at;
  IF a IS NULL THEN RETURN NEW; END IF;
  IF upper(COALESCE(a->>'modo', a->>'modo_atendimento', '')) = 'IA' THEN RETURN NEW; END IF; -- ainda com o robô
  v_resp := COALESCE(a->>'usuario_responsavel_id', a->>'responsavel_id');
  IF v_resp IS NOT NULL THEN
    v_dest := ARRAY[public.push_atend_usuario(v_resp)];
  ELSE
    v_dest := public.push_atend_equipe(COALESCE(a->>'kanban_nome_id', a->>'kanban_id'), a->>'empresa_id');
  END IF;
  IF v_dest IS NULL OR cardinality(v_dest) = 0 THEN RETURN NEW; END IF;
  SELECT COALESCE(to_jsonb(p)->>'nome', to_jsonb(p)->>'razao_social') INTO v_nome
    FROM public.pessoas p WHERE p.id::text = COALESCE(a->>'pessoas_id', a->>'pessoa_id');
  v_txt := COALESCE(NULLIF(m->>'mensagem', ''), NULLIF(m->>'conteudo', ''), NULLIF(m->>'texto', ''), '📎 Arquivo recebido');
  PERFORM public.push_enfileirar(v_dest, 'Mensagem de ' || COALESCE(v_nome, 'cliente'),
    left(v_txt, 160), '/atendimentos', 'atend-wpp-' || v_at, false);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW; -- aviso nunca impede gravar a mensagem
END $$;
DROP TRIGGER IF EXISTS push_atendimento_msg ON public.atendimentos_mensagem;
CREATE TRIGGER push_atendimento_msg AFTER INSERT ON public.atendimentos_mensagem
  FOR EACH ROW EXECUTE FUNCTION public.push_trg_atendimento_msg();

-- 2) Chamado entrou na fila
CREATE OR REPLACE FUNCTION public.push_atend_aguardando(a jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(a->>'usuario_responsavel_id', a->>'responsavel_id') IS NULL
     AND upper(COALESCE(a->>'modo', a->>'modo_atendimento', '')) <> 'IA'
     AND COALESCE(a->>'status_atendimento', a->>'situacao', a->>'status', '') !~* '(encerr|finaliz|conclu|fechad)'
$$;

CREATE OR REPLACE FUNCTION public.push_trg_atendimento_fila() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n jsonb := to_jsonb(NEW); v_dest uuid[];
BEGIN
  IF NOT public.push_atend_aguardando(n) THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND public.push_atend_aguardando(to_jsonb(OLD)) THEN RETURN NEW; END IF; -- já estava na fila
  v_dest := public.push_atend_equipe(COALESCE(n->>'kanban_nome_id', n->>'kanban_id'), n->>'empresa_id');
  IF cardinality(v_dest) = 0 THEN RETURN NEW; END IF;
  PERFORM public.push_enfileirar(v_dest, '🟡 Novo chamado na fila',
    trim('Chamado ' || COALESCE(n->>'protocolo', '') || ' aguardando atendente.'), '/atendimentos', 'fila-' || NEW.id, true);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS push_atendimento_fila ON public.atendimentos;
CREATE TRIGGER push_atendimento_fila AFTER INSERT OR UPDATE ON public.atendimentos
  FOR EACH ROW EXECUTE FUNCTION public.push_trg_atendimento_fila();
