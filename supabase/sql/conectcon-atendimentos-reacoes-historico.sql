-- ConectCon HUB — Atendimentos: reações, apagar para todos, histórico do contato e vídeos maiores.
-- Pode rodar mais de uma vez. Rode inteiro no SQL Editor.

-- 1) Colunas novas nas mensagens
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS reacoes jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS apagada_para_todos boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS idx_atend_msg_zapi ON public.atendimentos_mensagem (message_id_zapi) WHERE message_id_zapi IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_atend_msg_externo ON public.atendimentos_mensagem (externo_id) WHERE externo_id IS NOT NULL;

-- 2) Reação recebida pelo webhook da Z-API (cliente reagiu, ou alguém reagiu pelo celular da empresa)
DROP FUNCTION IF EXISTS public.zapi_webhook_reacao(text, text, text, text, boolean);
CREATE FUNCTION public.zapi_webhook_reacao(p_token text, p_telefone text, p_mensagem text, p_emoji text, p_de_nos boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_inst public.empresas_instancias%ROWTYPE; v_id uuid; v_lista jsonb; v_origem text;
BEGIN
  SELECT * INTO v_inst FROM public.empresas_instancias WHERE webhook_token = p_token AND length(coalesce(p_token,'')) >= 20;
  IF NOT FOUND OR coalesce(p_mensagem,'') = '' THEN RETURN jsonb_build_object('ok', false); END IF;
  SELECT m.id, coalesce(m.reacoes,'[]'::jsonb) INTO v_id, v_lista
    FROM public.atendimentos_mensagem m JOIN public.atendimentos a ON a.id = m.atendimento_id
   WHERE (m.message_id_zapi = p_mensagem OR m.externo_id = p_mensagem)
     AND a.empresa_id = v_inst.empresa_id
   ORDER BY m.created_at DESC LIMIT 1;
  IF v_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'motivo', 'mensagem nao encontrada'); END IF;
  -- Eco da reação que o atendente fez pela plataforma: já está gravada.
  IF p_de_nos AND EXISTS (SELECT 1 FROM jsonb_array_elements(v_lista) x WHERE x->>'origem' = 'equipe' AND x->>'emoji' = coalesce(p_emoji,'')) THEN
    RETURN jsonb_build_object('ok', true, 'eco', true);
  END IF;
  v_origem := CASE WHEN p_de_nos THEN 'equipe' ELSE 'cliente' END;
  -- Uma reação por autor: troca a anterior; emoji vazio remove.
  SELECT coalesce(jsonb_agg(x), '[]'::jsonb) INTO v_lista FROM jsonb_array_elements(v_lista) x
   WHERE NOT (x->>'origem' = v_origem AND coalesce(x->>'autor','') = CASE WHEN p_de_nos THEN 'whatsapp' ELSE '' END);
  IF coalesce(p_emoji,'') <> '' THEN
    v_lista := v_lista || jsonb_build_array(jsonb_build_object('emoji', left(p_emoji,16), 'origem', v_origem,
      'autor', CASE WHEN p_de_nos THEN 'whatsapp' ELSE NULL END, 'em', now()));
  END IF;
  UPDATE public.atendimentos_mensagem SET reacoes = v_lista WHERE id = v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $$;
REVOKE ALL ON FUNCTION public.zapi_webhook_reacao(text, text, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.zapi_webhook_reacao(text, text, text, text, boolean) TO anon, authenticated, service_role;

-- 3) Mensagens apagadas para todos nunca voltam para a tela
DROP FUNCTION IF EXISTS public.fn_atendimentos_mensagens(uuid, int);
CREATE FUNCTION public.fn_atendimentos_mensagens(p_atendimento_id uuid, p_limite int DEFAULT 600)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(t.j ORDER BY t.c), '[]'::jsonb)
  FROM (SELECT to_jsonb(m) j, m.created_at c FROM public.atendimentos_mensagem m
         WHERE m.atendimento_id = p_atendimento_id AND m.oculta_para_atendente IS NOT TRUE AND m.apagada_para_todos IS NOT TRUE
         ORDER BY m.created_at DESC LIMIT least(coalesce(p_limite,600),1000)) t;
$$;
GRANT EXECUTE ON FUNCTION public.fn_atendimentos_mensagens(uuid, int) TO authenticated;

-- 4) Conversas anteriores do mesmo contato (outros protocolos), mais recentes primeiro por protocolo.
--    SECURITY INVOKER: o RLS de cada usuário continua valendo.
DROP FUNCTION IF EXISTS public.fn_atendimentos_historico_contato(uuid, int);
CREATE FUNCTION public.fn_atendimentos_historico_contato(p_atendimento_id uuid, p_limite int DEFAULT 300)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH atual AS (SELECT id, pessoas_id, empresa_id, created_at FROM public.atendimentos WHERE id = p_atendimento_id),
  ult AS (
    SELECT m.id, m.atendimento_id, m.created_at, a.created_at AS at_criado,
           to_jsonb(m) || jsonb_build_object('_protocolo', a.protocolo, '_encerrado_em', a.encerrado_em) AS j
      FROM atual x
      JOIN public.atendimentos a ON a.pessoas_id = x.pessoas_id AND a.empresa_id = x.empresa_id
                                AND a.id <> x.id AND a.created_at <= x.created_at
      JOIN public.atendimentos_mensagem m ON m.atendimento_id = a.id
     WHERE x.pessoas_id IS NOT NULL AND m.oculta_para_atendente IS NOT TRUE AND m.apagada_para_todos IS NOT TRUE
       AND coalesce(m.msg_interna, false) = false
     ORDER BY m.created_at DESC
     LIMIT least(coalesce(p_limite,300),1000))
  SELECT coalesce(jsonb_agg(u.j ORDER BY u.at_criado, u.created_at), '[]'::jsonb) FROM ult u;
$$;
GRANT EXECUTE ON FUNCTION public.fn_atendimentos_historico_contato(uuid, int) TO authenticated;
CREATE INDEX IF NOT EXISTS idx_atendimentos_pessoa_empresa ON public.atendimentos (pessoas_id, empresa_id, created_at);

-- 5) Arquivos do chat até 100 MB (vídeos de mais de 1 minuto).
--    Atenção: no plano gratuito do Supabase o limite global é 50 MB; no Pro, ajuste em Storage > Settings se precisar.
UPDATE storage.buckets SET file_size_limit = 104857600 WHERE id = 'chat_media';

NOTIFY pgrst, 'reload schema';
