-- AtendeAI · Condomínios · (1) Aviso do Interfone por WhatsApp  (2) Achados & Perdidos
-- Requer os scripts do interfone já rodados. Seguro para rodar mais de uma vez.
BEGIN;

-- ===== 1. Interfone → WhatsApp =====
-- Chave que só o servidor do sistema conhece (nunca vai para o navegador).
CREATE TABLE IF NOT EXISTS public.cond_interfone_segredo (id int PRIMARY KEY DEFAULT 1 CHECK (id = 1), valor text NOT NULL);
REVOKE ALL ON public.cond_interfone_segredo FROM PUBLIC, anon, authenticated;
ALTER TABLE public.cond_interfone_segredo ENABLE ROW LEVEL SECURITY;
INSERT INTO public.cond_interfone_segredo (id, valor) VALUES (1, 'd4bffe1933df9294d26844db8e6697ecb6e40e1923deae5a')
  ON CONFLICT (id) DO UPDATE SET valor = EXCLUDED.valor;

ALTER TABLE public.cond_interfone_chamadas ADD COLUMN IF NOT EXISTS whats_avisados text[] NOT NULL DEFAULT '{}';

-- Devolve quem entrou no toque e ainda não recebeu WhatsApp (e marca como avisado).
CREATE OR REPLACE FUNCTION public.cond_interfone_whats(p_id uuid, p_token text, p_segredo text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.cond_interfone_chamadas; v_et int; v_ids text[]; v_dest jsonb;
BEGIN
  IF p_segredo IS DISTINCT FROM (SELECT valor FROM public.cond_interfone_segredo WHERE id = 1) THEN RAISE EXCEPTION 'Não autorizado'; END IF;
  SELECT * INTO c FROM public.cond_interfone_chamadas WHERE id = p_id AND token = p_token FOR UPDATE;
  IF NOT FOUND OR c.status <> 'chamando' THEN RETURN jsonb_build_object('destinos', '[]'::jsonb); END IF;
  v_et := public.cond_interfone_etapa(c);
  IF v_et < 0 THEN RETURN jsonb_build_object('destinos', '[]'::jsonb); END IF;
  SELECT array_agg(DISTINCT u.id) INTO v_ids
    FROM jsonb_array_elements(c.etapas) WITH ORDINALITY e(lista, i), jsonb_array_elements_text(e.lista) u(id)
   WHERE e.i - 1 <= v_et AND u.id <> 'central' AND NOT (u.id = ANY(c.whats_avisados)) AND NOT (u.id::uuid = ANY(c.recusas));
  IF v_ids IS NULL THEN RETURN jsonb_build_object('destinos', '[]'::jsonb); END IF;
  UPDATE public.cond_interfone_chamadas SET whats_avisados = whats_avisados || v_ids WHERE id = c.id;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('nome', split_part(COALESCE(to_jsonb(us)->>'nome', ''), ' ', 1),
           'telefone', COALESCE(NULLIF(to_jsonb(us)->>'whatsapp',''), NULLIF(to_jsonb(us)->>'celular',''), NULLIF(to_jsonb(us)->>'telefone','')))), '[]'::jsonb)
    INTO v_dest FROM public.usuarios us WHERE us.id::text = ANY(v_ids);
  RETURN jsonb_build_object(
    'destinos', v_dest,
    'visitante', c.visitante_nome, 'motivo', c.motivo,
    'unidade', (SELECT COALESCE(b.nome || ' · ', '') || 'Unidade ' || un.numero FROM public.cond_unidades un LEFT JOIN public.cond_blocos b ON b.id = un.cond_bloco_id WHERE un.id = c.cond_unidade_id),
    'condominio', (SELECT COALESCE(to_jsonb(e)->>'nome_fantasia', to_jsonb(e)->>'nome', to_jsonb(e)->>'razao_social', 'Condomínio') FROM public.empresas e WHERE e.id = c.condominio_id),
    'instancias', (SELECT COALESCE(jsonb_agg(to_jsonb(i)), '[]'::jsonb) FROM public.empresas_instancias i WHERE i.empresa_id = c.condominio_id)
  );
END $$;
REVOKE ALL ON FUNCTION public.cond_interfone_whats(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cond_interfone_whats(uuid, text, text) TO anon, authenticated;

-- ===== 2. Achados & Perdidos =====
CREATE TABLE IF NOT EXISTS public.cond_achados (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  titulo text NOT NULL,
  categoria text NOT NULL DEFAULT 'outros',
  descricao text,
  local_encontrado text,
  local_guardado text,
  foto text,
  encontrado_em timestamptz NOT NULL DEFAULT now(),
  encontrado_por text,
  sensivel boolean NOT NULL DEFAULT false,      -- documentos/cartões: vitrine mostra só foto borrada e título
  status text NOT NULL DEFAULT 'guardado' CHECK (status IN ('guardado','reclamado','devolvido','doado')),
  reclamado_por uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
  reclamado_em timestamptz,
  reclamado_obs text,
  devolvido_para text,
  devolvido_documento text,
  devolvido_unidade text,
  devolvido_em timestamptz,
  devolvido_por uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_achados TO authenticated;
GRANT ALL ON public.cond_achados TO service_role;
ALTER TABLE public.cond_achados ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_achados_gestao ON public.cond_achados;
CREATE POLICY cond_achados_gestao ON public.cond_achados FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));
CREATE INDEX IF NOT EXISTS cond_achados_idx ON public.cond_achados(condominio_id, status, encontrado_em DESC);

-- Morador do condomínio?
CREATE OR REPLACE FUNCTION public.cond_morador_de(p_condominio uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.cond_unidades un JOIN public.cond_unidades_vinculos v ON v.cond_unidade_id = un.id
   WHERE un.condominio_id = p_condominio AND v.usuario_id = auth.uid() AND COALESCE(v.status, true) AND NOT COALESCE(v.arquivado, false))
$$;

-- Vitrine do morador: itens guardados/reclamados, sem dados de quem achou nem de quem retirou (LGPD).
CREATE OR REPLACE FUNCTION public.cond_achados_vitrine(p_condominio uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', a.id, 'titulo', a.titulo, 'categoria', a.categoria,
      'descricao', CASE WHEN a.sensivel THEN NULL ELSE a.descricao END, 'local_encontrado', a.local_encontrado,
      'foto', a.foto, 'sensivel', a.sensivel, 'encontrado_em', a.encontrado_em, 'status', a.status,
      'meu', a.reclamado_por = auth.uid()) ORDER BY a.encontrado_em DESC), '[]'::jsonb)
  FROM public.cond_achados a
  WHERE a.condominio_id = p_condominio AND a.status IN ('guardado','reclamado') AND public.cond_morador_de(p_condominio)
$$;

CREATE OR REPLACE FUNCTION public.cond_achados_reivindicar(p_id uuid, p_obs text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.cond_achados;
BEGIN
  SELECT * INTO a FROM public.cond_achados WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT public.cond_morador_de(a.condominio_id) THEN RAISE EXCEPTION 'Item não encontrado'; END IF;
  IF a.status <> 'guardado' THEN RAISE EXCEPTION 'Este item já foi reivindicado por outra pessoa'; END IF;
  UPDATE public.cond_achados SET status = 'reclamado', reclamado_por = auth.uid(), reclamado_em = now(), reclamado_obs = left(p_obs, 500) WHERE id = p_id;
END $$;
REVOKE ALL ON FUNCTION public.cond_morador_de(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cond_achados_vitrine(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cond_achados_reivindicar(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cond_morador_de(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cond_achados_vitrine(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cond_achados_reivindicar(uuid, text) TO authenticated;

INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Achados & Perdidos', '/condominios/achados', 'PackageSearch', false, 10, true, p.id
  FROM (SELECT id FROM public.funcoes WHERE path = '/condominios' AND funcoes_pai_id IS NULL LIMIT 1) p
 WHERE NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = '/condominios/achados');

COMMIT;
NOTIFY pgrst, 'reload schema';
