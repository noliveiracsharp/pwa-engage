-- Atende.ai — Tarefas pelo Chat da equipe + Link fiscal de itens para o contador
BEGIN;

-- 1) TAREFAS ENTRE USUÁRIOS
CREATE TABLE IF NOT EXISTS public.tarefas_usuarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  criado_por uuid NOT NULL,
  responsavel_id uuid NOT NULL,
  titulo text NOT NULL,
  descricao text,
  data_solicitacao date NOT NULL DEFAULT current_date,
  data_entrega date,
  anexos jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'aguardando' CHECK (status IN ('aguardando', 'andamento', 'recusada', 'concluida')),
  motivo_recusa text,
  respondido_em timestamptz,
  concluido_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tarefas_usuarios_resp_idx ON public.tarefas_usuarios(responsavel_id, status);
CREATE INDEX IF NOT EXISTS tarefas_usuarios_criador_idx ON public.tarefas_usuarios(criado_por, status);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.tarefas_usuarios TO authenticated;
GRANT ALL ON public.tarefas_usuarios TO service_role;
ALTER TABLE public.tarefas_usuarios ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tarefas_usuarios_sel ON public.tarefas_usuarios;
DROP POLICY IF EXISTS tarefas_usuarios_ins ON public.tarefas_usuarios;
DROP POLICY IF EXISTS tarefas_usuarios_upd ON public.tarefas_usuarios;
DROP POLICY IF EXISTS tarefas_usuarios_del ON public.tarefas_usuarios;
CREATE POLICY tarefas_usuarios_sel ON public.tarefas_usuarios FOR SELECT TO authenticated USING (empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY tarefas_usuarios_ins ON public.tarefas_usuarios FOR INSERT TO authenticated WITH CHECK (empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY tarefas_usuarios_upd ON public.tarefas_usuarios FOR UPDATE TO authenticated USING (empresa_id::text = public.app_usuario_empresa_id()::text);
CREATE POLICY tarefas_usuarios_del ON public.tarefas_usuarios FOR DELETE TO authenticated USING (empresa_id::text = public.app_usuario_empresa_id()::text);

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.tarefas_usuarios;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2) LINK FISCAL PARA O CONTADOR
CREATE TABLE IF NOT EXISTS public.itens_fiscal_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  itens text[] NOT NULL DEFAULT '{}',
  expira_em timestamptz NOT NULL DEFAULT now() + interval '30 days',
  respondido_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.itens_fiscal_links TO authenticated;
GRANT ALL ON public.itens_fiscal_links TO service_role;
ALTER TABLE public.itens_fiscal_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS itens_fiscal_links_all ON public.itens_fiscal_links;
CREATE POLICY itens_fiscal_links_all ON public.itens_fiscal_links FOR ALL TO authenticated
  USING (empresa_id::text = public.app_usuario_empresa_id()::text)
  WITH CHECK (empresa_id::text = public.app_usuario_empresa_id()::text);

CREATE OR REPLACE FUNCTION public.obter_itens_fiscal_publico(_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v public.itens_fiscal_links%ROWTYPE;
BEGIN
  SELECT * INTO v FROM public.itens_fiscal_links WHERE token = _token;
  IF NOT FOUND OR v.expira_em < now() THEN RETURN jsonb_build_object('encontrado', false); END IF;
  RETURN jsonb_build_object(
    'encontrado', true,
    'respondido_em', v.respondido_em,
    'empresa', (SELECT jsonb_build_object(
        'nome', COALESCE(to_jsonb(e)->>'nome_fantasia', to_jsonb(e)->>'razao_social', to_jsonb(e)->>'nome'),
        'logo', to_jsonb(e)->>'logo') FROM public.empresas e WHERE e.id = v.empresa_id),
    'itens', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', it.id, 'codigo', it.codigo, 'descricao', it.descricao, 'tipo', it.tipo,
        'ncm', it.ncm, 'cest', it.cest, 'origem', it.origem, 'cfop_padrao', it.cfop_padrao,
        'csosn_cst', it.csosn_cst, 'lc116', it.lc116, 'cod_tributacao_municipio', it.cod_tributacao_municipio,
        'aliquota_iss', it.aliquota_iss) ORDER BY it.descricao)
      FROM public.itens it WHERE it.empresa_id = v.empresa_id AND it.id::text = ANY (v.itens)), '[]'::jsonb));
END $$;
GRANT EXECUTE ON FUNCTION public.obter_itens_fiscal_publico(uuid) TO anon, authenticated;

-- _itens: [{ "id": "...", "ncm": "", "cest": "", "origem": "", "cfop_padrao": "", "csosn_cst": "", "lc116": "", "cod_tributacao_municipio": "", "aliquota_iss": n }]
CREATE OR REPLACE FUNCTION public.salvar_itens_fiscal_publico(_token uuid, _itens jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v public.itens_fiscal_links%ROWTYPE; r jsonb; n int := 0;
BEGIN
  SELECT * INTO v FROM public.itens_fiscal_links WHERE token = _token;
  IF NOT FOUND OR v.expira_em < now() THEN RETURN jsonb_build_object('sucesso', false, 'mensagem', 'Link inválido ou expirado.'); END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(_itens, '[]'::jsonb)) LOOP
    IF NOT ((r->>'id') = ANY (v.itens)) THEN CONTINUE; END IF;
    UPDATE public.itens SET
      ncm = NULLIF(regexp_replace(COALESCE(r->>'ncm', ''), '\D', '', 'g'), ''),
      cest = NULLIF(regexp_replace(COALESCE(r->>'cest', ''), '\D', '', 'g'), ''),
      origem = NULLIF(r->>'origem', ''),
      cfop_padrao = NULLIF(regexp_replace(COALESCE(r->>'cfop_padrao', ''), '\D', '', 'g'), ''),
      csosn_cst = NULLIF(trim(COALESCE(r->>'csosn_cst', '')), ''),
      lc116 = NULLIF(trim(COALESCE(r->>'lc116', '')), ''),
      cod_tributacao_municipio = NULLIF(trim(COALESCE(r->>'cod_tributacao_municipio', '')), ''),
      aliquota_iss = NULLIF(r->>'aliquota_iss', '')::numeric
    WHERE id::text = r->>'id' AND empresa_id = v.empresa_id;
    n := n + 1;
  END LOOP;
  UPDATE public.itens_fiscal_links SET respondido_em = now() WHERE id = v.id;
  RETURN jsonb_build_object('sucesso', true, 'atualizados', n);
END $$;
GRANT EXECUTE ON FUNCTION public.salvar_itens_fiscal_publico(uuid, jsonb) TO anon, authenticated;

COMMIT;
NOTIFY pgrst, 'reload schema';
