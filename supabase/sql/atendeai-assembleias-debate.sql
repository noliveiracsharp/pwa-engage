-- AtendeAI · Condomínios · Assembleias · Fórum de debate por pauta (com ou sem mediação)
-- Rode depois de atendeai-condominios-assembleias.sql. Seguro para rodar mais de uma vez.
BEGIN;

ALTER TABLE public.cond_assembleia_pautas
  ADD COLUMN IF NOT EXISTS debate_ativo boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS debate_moderado boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS debate_encerrado boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.cond_assembleia_mensagens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assembleia_id uuid NOT NULL REFERENCES public.cond_assembleias(id) ON DELETE CASCADE,
  pauta_id uuid NOT NULL REFERENCES public.cond_assembleia_pautas(id) ON DELETE CASCADE,
  unidade_id uuid REFERENCES public.cond_unidades(id) ON DELETE SET NULL,
  usuario_id uuid DEFAULT auth.uid(),
  autor_nome text,
  texto text NOT NULL CHECK (length(btrim(texto)) BETWEEN 1 AND 4000),
  oficial boolean NOT NULL DEFAULT false,
  fixada boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'publicada' CHECK (status IN ('pendente','publicada','rejeitada')),
  motivo_rejeicao text,
  moderada_por uuid,
  moderada_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.cond_assembleia_mensagens TO authenticated;
GRANT ALL ON public.cond_assembleia_mensagens TO service_role;
ALTER TABLE public.cond_assembleia_mensagens ENABLE ROW LEVEL SECURITY;
-- Leitura direta só para a gestão (Realtime). Moradores leem/escrevem pelas funções abaixo.
DROP POLICY IF EXISTS cond_assembleia_mensagens_gestao ON public.cond_assembleia_mensagens;
CREATE POLICY cond_assembleia_mensagens_gestao ON public.cond_assembleia_mensagens FOR SELECT TO authenticated
  USING (public.cond_assembleia_eh_gestor(assembleia_id));
CREATE INDEX IF NOT EXISTS cond_assembleia_mensagens_pauta_idx ON public.cond_assembleia_mensagens(pauta_id, created_at);

-- Lista o debate: gestão vê tudo; morador vê publicadas + as próprias (com situação).
CREATE OR REPLACE FUNCTION public.cond_assembleia_debate_listar(p_pauta uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.cond_assembleia_pautas; g boolean; pode_ler boolean;
BEGIN
  SELECT * INTO p FROM public.cond_assembleia_pautas WHERE id = p_pauta;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pauta não encontrada.'; END IF;
  g := public.cond_assembleia_eh_gestor(p.assembleia_id);
  pode_ler := g OR EXISTS (SELECT 1 FROM public.cond_assembleia_unidades_do_usuario(p.assembleia_id));
  IF NOT pode_ler THEN RAISE EXCEPTION 'Somente proprietários ou procuradores participam do debate.'; END IF;
  RETURN jsonb_build_object(
    'gestor', g,
    'ativo', p.debate_ativo, 'moderado', p.debate_moderado, 'encerrado', p.debate_encerrado OR p.status = 'encerrada',
    'mensagens', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id, 'autor', COALESCE(m.autor_nome, 'Condômino'),
        'unidade', (SELECT un.numero FROM public.cond_unidades un WHERE un.id = m.unidade_id),
        'texto', m.texto, 'oficial', m.oficial, 'fixada', m.fixada, 'status', m.status,
        'motivo', CASE WHEN g OR m.usuario_id = auth.uid() THEN m.motivo_rejeicao END,
        'minha', m.usuario_id = auth.uid(), 'em', m.created_at) ORDER BY m.fixada DESC, m.created_at)
      FROM public.cond_assembleia_mensagens m
      WHERE m.pauta_id = p_pauta AND (g OR m.status = 'publicada' OR m.usuario_id = auth.uid())), '[]'::jsonb));
END $$;

-- Enviar mensagem. Gestão publica direto como "Mesa"; morador passa pela mediação se ativada.
CREATE OR REPLACE FUNCTION public.cond_assembleia_debate_enviar(p_pauta uuid, p_texto text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.cond_assembleia_pautas; a public.cond_assembleias; g boolean; u uuid; st text; n integer;
BEGIN
  IF p_texto IS NULL OR length(btrim(p_texto)) = 0 THEN RAISE EXCEPTION 'Escreva a mensagem.'; END IF;
  IF length(p_texto) > 4000 THEN RAISE EXCEPTION 'Mensagem muito longa (máx. 4000 caracteres).'; END IF;
  SELECT * INTO p FROM public.cond_assembleia_pautas WHERE id = p_pauta;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pauta não encontrada.'; END IF;
  SELECT * INTO a FROM public.cond_assembleias WHERE id = p.assembleia_id;
  IF NOT p.debate_ativo THEN RAISE EXCEPTION 'Esta pauta não tem debate.'; END IF;
  IF p.debate_encerrado OR p.status = 'encerrada' OR a.status IN ('rascunho','finalizada','cancelada') THEN RAISE EXCEPTION 'O debate desta pauta está fechado.'; END IF;
  g := public.cond_assembleia_eh_gestor(a.id);
  IF NOT g THEN
    SELECT x INTO u FROM public.cond_assembleia_unidades_do_usuario(a.id) x LIMIT 1;
    IF u IS NULL THEN RAISE EXCEPTION 'Somente proprietários ou procuradores participam do debate.'; END IF;
    SELECT count(*) INTO n FROM public.cond_assembleia_mensagens WHERE usuario_id = auth.uid() AND created_at > now() - interval '1 minute';
    IF n >= 5 THEN RAISE EXCEPTION 'Muitas mensagens seguidas. Aguarde um minuto.'; END IF;
  END IF;
  st := CASE WHEN g OR NOT p.debate_moderado THEN 'publicada' ELSE 'pendente' END;
  INSERT INTO public.cond_assembleia_mensagens (assembleia_id, pauta_id, unidade_id, usuario_id, autor_nome, texto, oficial, status)
  VALUES (a.id, p_pauta, u, auth.uid(),
          CASE WHEN g THEN 'Mesa diretora' ELSE (SELECT nome FROM public.usuarios WHERE id = auth.uid()) END,
          btrim(p_texto), g, st);
  RETURN st;
END $$;

-- Mediação: aprovar, rejeitar, fixar/desafixar ou excluir (somente gestão).
CREATE OR REPLACE FUNCTION public.cond_assembleia_debate_moderar(p_mensagem uuid, p_acao text, p_motivo text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.cond_assembleia_mensagens;
BEGIN
  SELECT * INTO m FROM public.cond_assembleia_mensagens WHERE id = p_mensagem;
  IF NOT FOUND THEN RAISE EXCEPTION 'Mensagem não encontrada.'; END IF;
  IF NOT public.cond_assembleia_eh_gestor(m.assembleia_id) THEN RAISE EXCEPTION 'Somente a gestão modera o debate.'; END IF;
  IF p_acao = 'aprovar' THEN UPDATE public.cond_assembleia_mensagens SET status = 'publicada', motivo_rejeicao = NULL, moderada_por = auth.uid(), moderada_em = now() WHERE id = m.id;
  ELSIF p_acao = 'rejeitar' THEN UPDATE public.cond_assembleia_mensagens SET status = 'rejeitada', fixada = false, motivo_rejeicao = NULLIF(btrim(p_motivo), ''), moderada_por = auth.uid(), moderada_em = now() WHERE id = m.id;
  ELSIF p_acao = 'fixar' THEN UPDATE public.cond_assembleia_mensagens SET fixada = NOT fixada WHERE id = m.id AND status = 'publicada';
  ELSIF p_acao = 'excluir' THEN DELETE FROM public.cond_assembleia_mensagens WHERE id = m.id;
  ELSE RAISE EXCEPTION 'Ação inválida.'; END IF;
END $$;

GRANT EXECUTE ON FUNCTION public.cond_assembleia_debate_listar(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_debate_enviar(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cond_assembleia_debate_moderar(uuid, text, text) TO authenticated;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.cond_assembleia_mensagens;
EXCEPTION WHEN duplicate_object THEN NULL; WHEN undefined_object THEN NULL; END $$;

COMMIT;
NOTIFY pgrst, 'reload schema';
