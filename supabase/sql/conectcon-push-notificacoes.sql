-- ConectCon HUB — Notificações Push (celular/computador, mesmo com o app fechado)
-- Idempotente. Rode no SQL Editor. Usa o mesmo segredo do aviso de WhatsApp do interfone
-- (tabela cond_interfone_segredo, criada em atendeai-interfone-whatsapp-achados.sql).
BEGIN;

-- 1) Aparelhos inscritos (um por navegador/celular de cada usuário)
CREATE TABLE IF NOT EXISTS public.push_inscricoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id uuid NOT NULL DEFAULT auth.uid(),
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  aparelho text,
  created_at timestamptz NOT NULL DEFAULT now(),
  ultimo_uso timestamptz
);
CREATE INDEX IF NOT EXISTS push_inscricoes_usuario_idx ON public.push_inscricoes(usuario_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_inscricoes TO authenticated;
GRANT ALL ON public.push_inscricoes TO service_role;
ALTER TABLE public.push_inscricoes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS push_inscricoes_dono ON public.push_inscricoes;
CREATE POLICY push_inscricoes_dono ON public.push_inscricoes FOR ALL TO authenticated
  USING (usuario_id = auth.uid()) WITH CHECK (usuario_id = auth.uid());

-- Inscrever/atualizar o aparelho (o endpoint pode ter sido de outro login no mesmo celular)
CREATE OR REPLACE FUNCTION public.push_inscrever(p_endpoint text, p_p256dh text, p_auth text, p_aparelho text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.push_inscricoes (usuario_id, endpoint, p256dh, auth, aparelho)
  VALUES (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_aparelho, 200))
  ON CONFLICT (endpoint) DO UPDATE SET usuario_id = auth.uid(), p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, aparelho = EXCLUDED.aparelho
$$;
REVOKE ALL ON FUNCTION public.push_inscrever(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.push_inscrever(text, text, text, text) TO authenticated;

-- 2) Fila de notificações (preenchida por gatilhos; o servidor do app envia)
CREATE TABLE IF NOT EXISTS public.push_fila (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id uuid NOT NULL,
  titulo text NOT NULL,
  corpo text,
  url text,
  tag text,
  urgente boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  pego_em timestamptz,
  enviado_em timestamptz
);
CREATE INDEX IF NOT EXISTS push_fila_pendente_idx ON public.push_fila(created_at) WHERE enviado_em IS NULL;
GRANT ALL ON public.push_fila TO service_role;
ALTER TABLE public.push_fila ENABLE ROW LEVEL SECURITY; -- sem políticas: só funções do sistema

CREATE OR REPLACE FUNCTION public.push_enfileirar(p_usuarios uuid[], p_titulo text, p_corpo text, p_url text, p_tag text, p_urgente boolean DEFAULT false)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.push_fila (usuario_id, titulo, corpo, url, tag, urgente)
  SELECT DISTINCT u, left(p_titulo, 120), left(p_corpo, 400), p_url, p_tag, p_urgente
    FROM unnest(p_usuarios) u
   WHERE u IS NOT NULL AND EXISTS (SELECT 1 FROM public.push_inscricoes i WHERE i.usuario_id = u)
$$;
REVOKE ALL ON FUNCTION public.push_enfileirar(uuid[], text, text, text, text, boolean) FROM PUBLIC;

-- Servidor do app (com o segredo) pega as pendentes já com os aparelhos de destino
CREATE OR REPLACE FUNCTION public.push_pendentes(p_segredo text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v jsonb;
BEGIN
  IF p_segredo IS DISTINCT FROM (SELECT valor FROM public.cond_interfone_segredo WHERE id = 1) THEN RAISE EXCEPTION 'Não autorizado'; END IF;
  DELETE FROM public.push_fila WHERE created_at < now() - interval '2 days';
  WITH pegos AS (
    UPDATE public.push_fila f SET pego_em = now()
     WHERE f.id IN (SELECT id FROM public.push_fila WHERE enviado_em IS NULL
                      AND (pego_em IS NULL OR pego_em < now() - interval '2 minutes')
                      AND created_at > now() - interval '30 minutes'
                    ORDER BY created_at LIMIT 100 FOR UPDATE SKIP LOCKED)
    RETURNING f.*
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', p.id, 'titulo', p.titulo, 'corpo', p.corpo, 'url', p.url, 'tag', p.tag, 'urgente', p.urgente,
      'aparelhos', (SELECT COALESCE(jsonb_agg(jsonb_build_object('endpoint', i.endpoint, 'p256dh', i.p256dh, 'auth', i.auth)), '[]'::jsonb)
                      FROM public.push_inscricoes i WHERE i.usuario_id = p.usuario_id))), '[]'::jsonb)
    INTO v FROM pegos p;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.push_concluir(p_segredo text, p_ids uuid[], p_invalidos text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_segredo IS DISTINCT FROM (SELECT valor FROM public.cond_interfone_segredo WHERE id = 1) THEN RAISE EXCEPTION 'Não autorizado'; END IF;
  UPDATE public.push_fila SET enviado_em = now() WHERE id = ANY(p_ids);
  DELETE FROM public.push_inscricoes WHERE endpoint = ANY(p_invalidos); -- aparelho desinstalado/expirado
END $$;
REVOKE ALL ON FUNCTION public.push_pendentes(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.push_concluir(text, uuid[], text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.push_pendentes(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.push_concluir(text, uuid[], text[]) TO anon, authenticated;

-- 3) GATILHOS — o que gera notificação

-- 3a) Interfone: a cada etapa de toque (mesmo momento em que sai o WhatsApp)
CREATE OR REPLACE FUNCTION public.push_trg_interfone() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_novos uuid[]; v_un text;
BEGIN
  SELECT array_agg(x::uuid) INTO v_novos FROM unnest(NEW.whats_avisados) x
   WHERE NOT (x = ANY(COALESCE(OLD.whats_avisados, '{}'))) AND x ~ '^[0-9a-f-]{36}$';
  IF v_novos IS NULL THEN RETURN NEW; END IF;
  SELECT COALESCE(b.nome || ' · ', '') || 'Unidade ' || un.numero INTO v_un
    FROM public.cond_unidades un LEFT JOIN public.cond_blocos b ON b.id = un.cond_bloco_id WHERE un.id = NEW.cond_unidade_id;
  PERFORM public.push_enfileirar(v_novos, '🔔 Interfone tocando' || COALESCE(' · ' || v_un, ''),
    NEW.visitante_nome || COALESCE(' — ' || NEW.motivo, '') || '. Toque para atender.',
    '/minha-unidade', 'interfone-' || NEW.id, true);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS push_interfone ON public.cond_interfone_chamadas;
CREATE TRIGGER push_interfone AFTER UPDATE OF whats_avisados ON public.cond_interfone_chamadas
  FOR EACH ROW EXECUTE FUNCTION public.push_trg_interfone();

-- 3b) Avisos internos da equipe (sininho: cotações, ofertas, projetos, chat etc.)
CREATE OR REPLACE FUNCTION public.push_trg_aviso_equipe() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.push_enfileirar(ARRAY[NEW.usuario_id], NEW.titulo, NEW.texto, COALESCE(NEW.link, '/'), 'equipe-' || NEW.id, false);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS push_aviso_equipe ON public.avisos_equipe;
CREATE TRIGGER push_aviso_equipe AFTER INSERT ON public.avisos_equipe
  FOR EACH ROW EXECUTE FUNCTION public.push_trg_aviso_equipe();

-- 3c) Atendimentos: resposta nova avisa o morador (notas internas da gestão nunca)
CREATE OR REPLACE FUNCTION public.push_trg_atend_msg() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.cond_atendimentos;
BEGIN
  IF NEW.interna THEN RETURN NEW; END IF;
  SELECT * INTO a FROM public.cond_atendimentos WHERE id = NEW.atendimento_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  PERFORM public.push_enfileirar(
    ARRAY(SELECT x FROM unnest(ARRAY[a.aberto_por, a.aberto_para]) x WHERE x IS DISTINCT FROM NEW.autor_id),
    'Atendimento #' || a.numero || ' respondido', left(regexp_replace(NEW.texto, '<[^>]+>', '', 'g'), 160),
    '/minha-unidade', 'atend-' || a.id, false);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS push_atend_msg ON public.cond_atend_mensagens;
CREATE TRIGGER push_atend_msg AFTER INSERT ON public.cond_atend_mensagens
  FOR EACH ROW EXECUTE FUNCTION public.push_trg_atend_msg();

COMMIT;
