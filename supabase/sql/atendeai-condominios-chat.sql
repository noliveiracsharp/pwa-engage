-- Chat do condomínio: opt-in por pessoa, sem tarefas, só moradores e equipe.
-- Pode rodar mais de uma vez.

ALTER TABLE public.cond_unidades_vinculos ADD COLUMN IF NOT EXISTS chat_optin boolean NOT NULL DEFAULT false;
ALTER TABLE public.cond_equipe ADD COLUMN IF NOT EXISTS chat_optin boolean NOT NULL DEFAULT false;

-- Quem pode conversar no condomínio (moradores titulares/familiares/prepostos e equipe ativa, ambos com opt-in).
CREATE OR REPLACE FUNCTION public.cond_chat_membros(p_condominio uuid)
RETURNS TABLE (usuario_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT v.usuario_id
    FROM public.cond_unidades_vinculos v
    JOIN public.cond_unidades u ON u.id = v.cond_unidade_id
   WHERE u.condominio_id = p_condominio
     AND v.status IS DISTINCT FROM false
     AND coalesce(v.arquivado, false) = false
     AND v.chat_optin = true
     AND v.papel IN ('proprietario','inquilino','familiar','preposto')
  UNION
  SELECT coalesce(e.usuario_id, us.id)
    FROM public.cond_equipe e
    LEFT JOIN public.usuarios us ON e.usuario_id IS NULL AND e.email IS NOT NULL AND lower(us.email) = lower(e.email)
   WHERE e.condominio_id = p_condominio
     AND e.status = true
     AND e.chat_optin = true
     AND (e.fim IS NULL OR e.fim >= CURRENT_DATE)
     AND coalesce(e.usuario_id, us.id) IS NOT NULL
$$;

-- Lista de contatos do chat; só quem também participa enxerga.
CREATE OR REPLACE FUNCTION public.cond_chat_participantes(p_condominio uuid)
RETURNS TABLE (id uuid, nome text, email text, foto_url text, status boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.cond_chat_membros(p_condominio) m WHERE m.usuario_id = auth.uid()) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT us.id, (to_jsonb(us)->>'nome'), (to_jsonb(us)->>'email'), (to_jsonb(us)->>'foto_url'), true
      FROM public.usuarios us
     WHERE us.id IN (SELECT m.usuario_id FROM public.cond_chat_membros(p_condominio) m)
     ORDER BY 2;
END $$;
GRANT EXECUTE ON FUNCTION public.cond_chat_participantes(uuid) TO authenticated;

-- Participante de um canal (evita recursão nas políticas).
CREATE OR REPLACE FUNCTION public.chat_participa_canal(p_canal uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.chat_interno_participantes WHERE canal_id = p_canal AND usuario_id = auth.uid())
$$;
CREATE OR REPLACE FUNCTION public.cond_chat_membro(p_condominio uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.cond_chat_membros(p_condominio) m WHERE m.usuario_id = auth.uid())
$$;

-- Políticas adicionais (somam às existentes) para moradores e equipe usarem o chat do condomínio.
DROP POLICY IF EXISTS cond_chat_canais ON public.chat_interno_canais;
CREATE POLICY cond_chat_canais ON public.chat_interno_canais FOR ALL TO authenticated
  USING (public.cond_chat_membro(empresa_id) AND (public.chat_participa_canal(id) OR NOT EXISTS (SELECT 1 FROM public.chat_interno_participantes p WHERE p.canal_id = id)))
  WITH CHECK (public.cond_chat_membro(empresa_id));

DROP POLICY IF EXISTS cond_chat_participantes ON public.chat_interno_participantes;
CREATE POLICY cond_chat_participantes ON public.chat_interno_participantes FOR ALL TO authenticated
  USING (usuario_id = auth.uid() OR public.chat_participa_canal(canal_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.chat_interno_canais c WHERE c.id = canal_id AND public.cond_chat_membro(c.empresa_id))
              AND usuario_id IN (SELECT m.usuario_id FROM public.chat_interno_canais c, public.cond_chat_membros(c.empresa_id) m WHERE c.id = canal_id));

DROP POLICY IF EXISTS cond_chat_mensagens ON public.chat_interno_mensagens;
CREATE POLICY cond_chat_mensagens ON public.chat_interno_mensagens FOR ALL TO authenticated
  USING (public.chat_participa_canal(canal_id))
  WITH CHECK (public.chat_participa_canal(canal_id) AND remetente_id = auth.uid());
