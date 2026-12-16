-- AtendeAI · Condomínios · Avisos & Comunicados (WhatsApp + e-mail, segmentação carteira/condomínio/torre/unidade)
-- Rode no SQL Editor.

CREATE TABLE IF NOT EXISTS public.cond_avisos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lote_id uuid NOT NULL,
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  tipo text NOT NULL DEFAULT 'geral',
  titulo text NOT NULL,
  mensagem text NOT NULL,
  canais text[] NOT NULL DEFAULT '{}',
  publico text NOT NULL DEFAULT 'todos',
  abrangencia text NOT NULL DEFAULT '',
  total integer NOT NULL DEFAULT 0,
  enviados integer NOT NULL DEFAULT 0,
  falhas integer NOT NULL DEFAULT 0,
  criado_por uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_avisos TO authenticated;
GRANT ALL ON public.cond_avisos TO service_role;
ALTER TABLE public.cond_avisos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_avisos_gestao ON public.cond_avisos;
CREATE POLICY cond_avisos_gestao ON public.cond_avisos FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));
CREATE INDEX IF NOT EXISTS cond_avisos_cond_idx ON public.cond_avisos(condominio_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.cond_avisos_envios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  aviso_id uuid NOT NULL REFERENCES public.cond_avisos(id) ON DELETE CASCADE,
  usuario_id uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
  cond_unidade_id uuid REFERENCES public.cond_unidades(id) ON DELETE SET NULL,
  nome text,
  unidades text,
  canal text NOT NULL CHECK (canal IN ('whatsapp','email')),
  destino text NOT NULL,
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','enviado','falha')),
  erro text,
  enviado_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_avisos_envios TO authenticated;
GRANT ALL ON public.cond_avisos_envios TO service_role;
ALTER TABLE public.cond_avisos_envios ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_avisos_envios_gestao ON public.cond_avisos_envios;
CREATE POLICY cond_avisos_envios_gestao ON public.cond_avisos_envios FOR ALL TO authenticated
  USING (aviso_id IN (SELECT a.id FROM public.cond_avisos a WHERE public.app_is_master() OR a.condominio_id IN (SELECT public.cond_empresas_visiveis())))
  WITH CHECK (aviso_id IN (SELECT a.id FROM public.cond_avisos a WHERE public.app_is_master() OR a.condominio_id IN (SELECT public.cond_empresas_visiveis())));
CREATE INDEX IF NOT EXISTS cond_avisos_envios_aviso_idx ON public.cond_avisos_envios(aviso_id);

-- Destinatários: pessoas com vínculo ativo nas unidades escolhidas (somente condomínios visíveis ao usuário).
CREATE OR REPLACE FUNCTION public.cond_avisos_destinatarios(p_condominios uuid[], p_blocos uuid[] DEFAULT NULL, p_unidades uuid[] DEFAULT NULL)
RETURNS TABLE (condominio_id uuid, cond_unidade_id uuid, unidade text, bloco text, usuario_id uuid, nome text, email text, celular text, papel text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT un.condominio_id, un.id, un.numero::text, b.nome::text, u.id, u.nome::text, u.email::text, u.celular::text, v.papel
    FROM public.cond_unidades un
    JOIN public.cond_unidades_vinculos v ON v.cond_unidade_id = un.id
    JOIN public.usuarios u ON u.id = v.usuario_id
    LEFT JOIN public.cond_blocos b ON b.id = un.cond_bloco_id
   WHERE un.condominio_id = ANY(p_condominios)
     AND (public.app_is_master() OR un.condominio_id IN (SELECT public.cond_empresas_visiveis()))
     AND (p_blocos IS NULL OR cardinality(p_blocos) = 0 OR un.cond_bloco_id = ANY(p_blocos))
     AND (p_unidades IS NULL OR cardinality(p_unidades) = 0 OR un.id = ANY(p_unidades))
     AND COALESCE(un.status, true) AND COALESCE(v.status, true)
     AND (v.data_fim IS NULL OR v.data_fim >= CURRENT_DATE)
$$;
REVOKE ALL ON FUNCTION public.cond_avisos_destinatarios(uuid[], uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cond_avisos_destinatarios(uuid[], uuid[], uuid[]) TO authenticated;

-- Função filha para liberar a seção por perfil
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Avisos & Comunicados', '/condominios/avisos', 'Megaphone', false, 7, true, p.id
  FROM (SELECT id FROM public.funcoes WHERE path = '/condominios' AND funcoes_pai_id IS NULL LIMIT 1) p
 WHERE NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = '/condominios/avisos');

NOTIFY pgrst, 'reload schema';
