-- Atende.ai — Widget de Chat Web (instâncias do tipo "chat") — v2
-- Correção: a tabela atendimentos_mensagem não tem a coluna from_me;
-- a direção é identificada por "direcao" ('entrada'/'saida') e usuario_id.
-- Rode no SQL Editor do seu banco (pode rodar por cima da v1).

ALTER TABLE public.empresas_instancias ADD COLUMN IF NOT EXISTS widget_config jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.atendimentos ADD COLUMN IF NOT EXISTS widget_sessao text;
ALTER TABLE public.atendimentos ADD COLUMN IF NOT EXISTS canal text;
CREATE INDEX IF NOT EXISTS atendimentos_widget_sessao_idx ON public.atendimentos(widget_sessao);

-- Configuração pública (somente campos visuais)
CREATE OR REPLACE FUNCTION public.widget_config_publica(p_instancia uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('nome', i.nome, 'config', COALESCE(i.widget_config, '{}'::jsonb))
  FROM public.empresas_instancias i
  WHERE i.id = p_instancia AND i.tipo = 'chat' AND COALESCE(i.status, true) = true;
$$;

-- Inicia (ou retoma) a conversa do visitante. Retorna o id do atendimento.
CREATE OR REPLACE FUNCTION public.widget_iniciar(p_instancia uuid, p_sessao text, p_nome text, p_telefone text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_inst record; v_pessoa uuid; v_at uuid; v_kanban uuid;
BEGIN
  IF length(coalesce(p_sessao,'')) < 20 THEN RAISE EXCEPTION 'Sessão inválida'; END IF;
  SELECT * INTO v_inst FROM public.empresas_instancias WHERE id = p_instancia AND tipo = 'chat';
  IF NOT FOUND THEN RAISE EXCEPTION 'Instância não encontrada'; END IF;

  SELECT id INTO v_at FROM public.atendimentos
   WHERE widget_sessao = p_sessao AND instancia_id = p_instancia
   ORDER BY created_at DESC LIMIT 1;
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

  v_kanban := nullif(v_inst.widget_config->>'kanban_id','')::uuid;
  IF v_kanban IS NULL THEN
    SELECT id INTO v_kanban FROM public.kanban_nome WHERE empresa_id = v_inst.empresa_id ORDER BY created_at LIMIT 1;
  END IF;

  INSERT INTO public.atendimentos(pessoas_id, instancia_id, empresa_id, kanban_nome_id, modo_atendimento, widget_sessao, canal)
  VALUES (v_pessoa, p_instancia, v_inst.empresa_id, v_kanban, 'Humano', p_sessao, 'chat_web')
  RETURNING id INTO v_at;
  RETURN v_at;
END $$;

-- Visitante envia mensagem (direção = entrada, sem usuario_id)
CREATE OR REPLACE FUNCTION public.widget_enviar(p_sessao text, p_atendimento uuid, p_texto text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_at record;
BEGIN
  SELECT * INTO v_at FROM public.atendimentos WHERE id = p_atendimento AND widget_sessao = p_sessao;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conversa não encontrada'; END IF;
  IF length(trim(coalesce(p_texto,''))) = 0 THEN RETURN; END IF;
  INSERT INTO public.atendimentos_mensagem(atendimento_id, mensagem, tipo, direcao, empresa_id, instancia_id)
  VALUES (p_atendimento, left(p_texto, 4000), 'texto', 'entrada', v_at.empresa_id, v_at.instancia_id);
END $$;

-- Visitante lê o histórico (sem notas internas nem mensagens apagadas)
-- from_me é derivado: mensagem da equipe = tem usuario_id ou direcao 'saida'.
CREATE OR REPLACE FUNCTION public.widget_mensagens(p_sessao text, p_atendimento uuid)
RETURNS TABLE(id uuid, mensagem text, from_me boolean, tipo text, midia_url text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.id, m.mensagem,
         (m.usuario_id IS NOT NULL OR lower(coalesce(m.direcao,'')) IN ('saida','out')) AS from_me,
         m.tipo, m.midia_url, m.created_at
  FROM public.atendimentos_mensagem m
  JOIN public.atendimentos a ON a.id = m.atendimento_id
  WHERE a.id = p_atendimento AND a.widget_sessao = p_sessao
    AND coalesce(m.msg_interna,false) = false
    AND coalesce(m.oculta_para_atendente,false) = false
  ORDER BY m.created_at;
$$;

GRANT EXECUTE ON FUNCTION public.widget_config_publica(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.widget_iniciar(uuid, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.widget_enviar(text, uuid, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.widget_mensagens(text, uuid) TO anon, authenticated;
