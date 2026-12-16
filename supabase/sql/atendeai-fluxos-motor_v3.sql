-- Compatibilidade com a estrutura existente (v2)
ALTER TABLE public.atendimentos ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();
ALTER TABLE public.atendimentos ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();
ALTER TABLE public.atendimentos ADD COLUMN IF NOT EXISTS dt_ultimo_whatsapp timestamptz;
ALTER TABLE public.atendimentos ADD COLUMN IF NOT EXISTS modo_atendimento text;
ALTER TABLE public.atendimentos ADD COLUMN IF NOT EXISTS canal text;
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS empresa_id uuid;
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS instancia_id uuid;
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS midia_url text;
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS externo_id text;
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS status_envio text;
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS tipo_midia text;
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS remetente_tipo text;

-- Atende.ai — Recebimento de WhatsApp (Z-API) + Motor de Fluxos
-- Execute no SQL Editor depois de atendeai-fluxos-atendimento.sql.
BEGIN;

-- Chave secreta do endereço de recebimento de cada instância
ALTER TABLE public.empresas_instancias ADD COLUMN IF NOT EXISTS webhook_token text;
UPDATE public.empresas_instancias SET webhook_token = replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','')
 WHERE webhook_token IS NULL;
ALTER TABLE public.empresas_instancias ALTER COLUMN webhook_token SET DEFAULT replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
CREATE UNIQUE INDEX IF NOT EXISTS empresas_instancias_webhook_token_idx ON public.empresas_instancias(webhook_token);

-- Evita gravar a mesma mensagem duas vezes (a Z-API pode reenviar)
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS externo_id text;
CREATE INDEX IF NOT EXISTS atendimentos_mensagem_externo_idx ON public.atendimentos_mensagem(externo_id);
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS status_envio text;
ALTER TABLE public.atendimentos ADD COLUMN IF NOT EXISTS canal text;
ALTER TABLE public.atendimentos ADD COLUMN IF NOT EXISTS prioridade text;

-- Atualiza só as colunas que existem na tabela
CREATE OR REPLACE FUNCTION public._fluxo_upd(p_tabela text, p_id uuid, p_dados jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_sets text;
BEGIN
  SELECT string_agg(format('%I = (jsonb_populate_record(null::public.%I, $1)).%I', c.column_name, p_tabela, c.column_name), ', ')
    INTO v_sets
    FROM information_schema.columns c
   WHERE c.table_schema = 'public' AND c.table_name = p_tabela AND p_dados ? c.column_name AND c.column_name <> 'id';
  IF v_sets IS NULL THEN RETURN; END IF;
  EXECUTE format('UPDATE public.%I SET %s WHERE id = $2', p_tabela, v_sets) USING p_dados, p_id;
END $$;
REVOKE ALL ON FUNCTION public._fluxo_upd(text, uuid, jsonb) FROM public, anon, authenticated;

-- 1) Recebe a mensagem do cliente: contato, atendimento, mensagem e estado do fluxo
CREATE OR REPLACE FUNCTION public.fluxo_webhook_receber(
  p_token text, p_telefone text, p_nome text, p_texto text,
  p_tipo text DEFAULT 'texto', p_midia text DEFAULT NULL, p_externo text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_inst public.empresas_instancias%ROWTYPE; v_pessoa uuid; v_at public.atendimentos%ROWTYPE; v_novo boolean := false;
  v_kanban uuid; v_etapa uuid; v_fone text; v_exec public.fluxos_execucoes%ROWTYPE; v_fluxo public.fluxos_atendimento%ROWTYPE; v_txt text;
BEGIN
  IF length(coalesce(p_token,'')) < 20 THEN RAISE EXCEPTION 'Token inválido'; END IF;
  SELECT * INTO v_inst FROM public.empresas_instancias WHERE webhook_token = p_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'Instância não encontrada'; END IF;

  IF p_externo IS NOT NULL AND EXISTS (SELECT 1 FROM public.atendimentos_mensagem WHERE externo_id = p_externo) THEN
    RETURN jsonb_build_object('duplicada', true);
  END IF;

  v_fone := regexp_replace(coalesce(p_telefone,''),'\D','','g');
  IF length(v_fone) < 8 THEN RAISE EXCEPTION 'Telefone inválido'; END IF;

  SELECT id INTO v_pessoa FROM public.pessoas
   WHERE empresa_id = v_inst.empresa_id
     AND right(regexp_replace(coalesce(telefone,''),'\D','','g'), 10) = right(v_fone, 10)
   LIMIT 1;
  IF v_pessoa IS NULL THEN
    INSERT INTO public.pessoas(nome, telefone, empresa_id, status)
    VALUES (left(coalesce(nullif(trim(p_nome),''), v_fone), 120), v_fone, v_inst.empresa_id, true)
    RETURNING id INTO v_pessoa;
    v_novo := true;
  END IF;

  -- Último atendimento aberto desta pessoa nesta instância
  SELECT a.* INTO v_at FROM public.atendimentos a
   WHERE a.pessoas_id = v_pessoa AND a.instancia_id = v_inst.id
     AND NOT EXISTS (SELECT 1 FROM public.kanban_etapas e
                      WHERE e.id = (to_jsonb(a)->>'kanban_etapa_id')::uuid AND e.is_default_encerrado = true)
   ORDER BY a.dt_ultimo_whatsapp DESC NULLS LAST, a.created_at DESC NULLS LAST LIMIT 1;

  IF v_at.id IS NULL THEN
    SELECT id INTO v_kanban FROM public.kanban_nome WHERE empresa_id = v_inst.empresa_id ORDER BY id LIMIT 1;
    SELECT id INTO v_etapa FROM public.kanban_etapas WHERE kanban_nome_id = v_kanban
     ORDER BY (is_default_humano IS TRUE) DESC, ordem NULLS LAST LIMIT 1;
    INSERT INTO public.atendimentos(pessoas_id, instancia_id, empresa_id, kanban_nome_id, modo_atendimento, canal)
    VALUES (v_pessoa, v_inst.id, v_inst.empresa_id, v_kanban, 'Humano', 'whatsapp')
    RETURNING * INTO v_at;
    IF v_etapa IS NOT NULL THEN
      PERFORM public._fluxo_upd('atendimentos', v_at.id, jsonb_build_object('kanban_etapa_id', v_etapa));
    END IF;
    v_novo := true;
  END IF;

  v_txt := left(coalesce(p_texto,''), 4000);
  INSERT INTO public.atendimentos_mensagem(atendimento_id, mensagem, tipo_midia, remetente_tipo, empresa_id, instancia_id, midia_url, externo_id)
  VALUES (v_at.id, v_txt, coalesce(p_tipo,'texto'), 'cliente', v_inst.empresa_id, v_inst.id, p_midia, p_externo);
  PERFORM public._fluxo_upd('atendimentos', v_at.id, jsonb_build_object('dt_ultimo_whatsapp', now(), 'updated_at', now()));

  -- Fluxo em andamento?
  SELECT * INTO v_exec FROM public.fluxos_execucoes
   WHERE atendimento_id = v_at.id ORDER BY created_at DESC LIMIT 1;

  IF v_exec.id IS NOT NULL AND v_exec.status IN ('ativo','aguardando') THEN
    SELECT * INTO v_fluxo FROM public.fluxos_atendimento WHERE id = v_exec.fluxo_id AND ativo;
  ELSIF v_exec.id IS NULL THEN
    -- Primeiro contato desta conversa: escolhe o fluxo ativo que combina
    SELECT f.* INTO v_fluxo FROM public.fluxos_atendimento f
     WHERE f.empresa_id = v_inst.empresa_id AND f.ativo
       AND (f.instancia_id IS NULL OR f.instancia_id = v_inst.id)
       AND (
         f.gatilho = 'mensagem_recebida'
         OR (f.gatilho = 'novo_contato' AND v_novo)
         OR (f.gatilho = 'palavra_chave' AND EXISTS (
               SELECT 1 FROM unnest(string_to_array(coalesce(f.palavras_chave,''), ',')) k
                WHERE trim(k) <> '' AND lower(v_txt) LIKE '%' || lower(trim(k)) || '%'))
       )
     ORDER BY (f.instancia_id IS NOT NULL) DESC, (f.gatilho = 'palavra_chave') DESC, f.updated_at DESC
     LIMIT 1;
    v_exec := NULL;
  END IF;

  RETURN jsonb_build_object(
    'atendimento_id', v_at.id,
    'empresa_id', v_inst.empresa_id,
    'telefone', v_fone,
    'novo', v_novo,
    'modo', coalesce(to_jsonb(v_at)->>'modo_atendimento', ''),
    'instancia', jsonb_build_object('id', v_inst.id, 'tipo', v_inst.tipo, 'tipo_envio', to_jsonb(v_inst)->>'tipo_envio',
       'instance_id', v_inst.instance_id, 'token', v_inst.token, 'client_token', to_jsonb(v_inst)->>'client_token',
       'n8n_webhook_url', to_jsonb(v_inst)->>'n8n_webhook_url', 'nome', v_inst.nome),
    'fluxo', CASE WHEN v_fluxo.id IS NULL THEN NULL ELSE jsonb_build_object('id', v_fluxo.id, 'nos', v_fluxo.nos, 'conexoes', v_fluxo.conexoes) END,
    'execucao', CASE WHEN v_exec.id IS NULL OR v_fluxo.id IS NULL THEN NULL
       ELSE jsonb_build_object('id', v_exec.id, 'no_atual', v_exec.no_atual, 'variaveis', v_exec.variaveis, 'status', v_exec.status) END
  );
END $$;

-- 2) Ações do motor no atendimento (sempre limitadas à empresa da instância)
CREATE OR REPLACE FUNCTION public.fluxo_webhook_acao(p_token text, p_atendimento uuid, p_acao text, p_dados jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_inst public.empresas_instancias%ROWTYPE; v_at public.atendimentos%ROWTYPE; v_id uuid; v_etapa public.kanban_etapas%ROWTYPE; v_pessoa uuid;
BEGIN
  SELECT * INTO v_inst FROM public.empresas_instancias WHERE webhook_token = p_token AND length(p_token) >= 20;
  IF NOT FOUND THEN RAISE EXCEPTION 'Instância não encontrada'; END IF;
  SELECT * INTO v_at FROM public.atendimentos WHERE id = p_atendimento AND empresa_id = v_inst.empresa_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Atendimento não encontrado'; END IF;
  v_pessoa := (to_jsonb(v_at)->>'pessoas_id')::uuid;

  IF p_acao = 'mensagem' THEN
    INSERT INTO public.atendimentos_mensagem(atendimento_id, mensagem, tipo_midia, remetente_tipo, empresa_id, instancia_id, status_envio)
    VALUES (v_at.id, left(coalesce(p_dados->>'texto',''), 4000), 'texto', 'ia', v_inst.empresa_id, v_inst.id, 'pendente')
    RETURNING id INTO v_id;
    RETURN jsonb_build_object('id', v_id);

  ELSIF p_acao = 'status_envio' THEN
    UPDATE public.atendimentos_mensagem SET status_envio = p_dados->>'status'
     WHERE id = (p_dados->>'id')::uuid AND atendimento_id = v_at.id;

  ELSIF p_acao = 'etapa' THEN
    SELECT e.* INTO v_etapa FROM public.kanban_etapas e
      JOIN public.kanban_nome k ON k.id = e.kanban_nome_id
     WHERE e.id = (p_dados->>'etapa_id')::uuid AND k.empresa_id = v_inst.empresa_id;
    IF v_etapa.id IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
    PERFORM public._fluxo_upd('atendimentos', v_at.id, jsonb_build_object(
      'kanban_nome_id', v_etapa.kanban_nome_id, 'kanban_etapa_id', v_etapa.id, 'kanban_etapas_id', v_etapa.id,
      'status', to_jsonb(v_etapa)->>'descricao', 'status_atendimento', to_jsonb(v_etapa)->>'descricao',
      'prioridade', nullif(p_dados->>'prioridade','')));

  ELSIF p_acao = 'modo' THEN
    PERFORM public._fluxo_upd('atendimentos', v_at.id, jsonb_build_object('modo_atendimento', p_dados->>'modo', 'modo', p_dados->>'modo'));

  ELSIF p_acao = 'encerrar' THEN
    SELECT * INTO v_etapa FROM public.kanban_etapas
     WHERE kanban_nome_id = v_at.kanban_nome_id AND is_default_encerrado = true LIMIT 1;
    IF v_etapa.id IS NOT NULL THEN
      PERFORM public._fluxo_upd('atendimentos', v_at.id, jsonb_build_object(
        'kanban_etapa_id', v_etapa.id, 'kanban_etapas_id', v_etapa.id, 'status', to_jsonb(v_etapa)->>'descricao', 'status_atendimento', to_jsonb(v_etapa)->>'descricao'));
    END IF;

  ELSIF p_acao = 'campo' THEN
    IF v_pessoa IS NOT NULL AND coalesce(p_dados->>'chave','') <> '' THEN
      UPDATE public.pessoas_camposperson SET valor = p_dados->>'valor'
       WHERE pessoa_id = v_pessoa AND chave = p_dados->>'chave';
      IF NOT FOUND THEN
        INSERT INTO public.pessoas_camposperson(pessoa_id, chave, valor, ordem)
        VALUES (v_pessoa, p_dados->>'chave', p_dados->>'valor',
          coalesce((SELECT ordem FROM public.empresas_camposperson WHERE empresa_id = v_inst.empresa_id AND chave = p_dados->>'chave' LIMIT 1), 0));
      END IF;
    END IF;

  ELSIF p_acao = 'execucao' THEN
    IF nullif(p_dados->>'id','') IS NOT NULL THEN
      UPDATE public.fluxos_execucoes SET no_atual = p_dados->>'no_atual', status = p_dados->>'status',
             variaveis = coalesce(p_dados->'variaveis','{}'::jsonb), updated_at = now()
       WHERE id = (p_dados->>'id')::uuid AND atendimento_id = v_at.id;
    ELSE
      INSERT INTO public.fluxos_execucoes(empresa_id, fluxo_id, atendimento_id, pessoa_id, no_atual, variaveis, status)
      SELECT v_inst.empresa_id, f.id, v_at.id, v_pessoa, p_dados->>'no_atual', coalesce(p_dados->'variaveis','{}'::jsonb), p_dados->>'status'
        FROM public.fluxos_atendimento f WHERE f.id = (p_dados->>'fluxo_id')::uuid AND f.empresa_id = v_inst.empresa_id;
    END IF;
  ELSE
    RAISE EXCEPTION 'Ação desconhecida';
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

GRANT EXECUTE ON FUNCTION public.fluxo_webhook_receber(text, text, text, text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fluxo_webhook_acao(text, uuid, text, jsonb) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
