-- ConectCon HUB — Condomínios: Terceirizados v2 (usa a tabela EMPRESAS)
-- O prestador é uma linha de public.empresas (is_fornecedor = true).
-- Aqui ficam só os dados do condomínio (vínculo) e os funcionários do prestador.
-- Rode no SQL Editor. Idempotente. Substitui o script v1 (não rode o v1).
BEGIN;

-- Limpa o modelo v1, se tiver sido criado e estiver vazio.
DO $$
BEGIN
  IF to_regclass('public.cond_terceirizados') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.cond_terceirizados) THEN
      RAISE EXCEPTION 'cond_terceirizados (v1) possui dados. Fale com o suporte antes de migrar.';
    END IF;
    DROP TABLE IF EXISTS public.cond_terceirizados_colaboradores CASCADE;
    DROP TABLE IF EXISTS public.cond_terceirizados_vinculos CASCADE;
    DROP TABLE public.cond_terceirizados CASCADE;
  END IF;
END $$;
DROP FUNCTION IF EXISTS public.cond_terc_vincular_documento(uuid, text);
DROP FUNCTION IF EXISTS public.cond_terc_visivel(uuid);

-- Vínculo prestador x condomínio (dados que mudam por condomínio)
CREATE TABLE IF NOT EXISTS public.cond_terceirizados_vinculos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  atividade text,
  contato text,
  telefone_contato text,
  obs_acesso text,
  ativo boolean NOT NULL DEFAULT true,
  criado_por uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (condominio_id, empresa_id)
);
CREATE INDEX IF NOT EXISTS cond_terc_vinc_emp_idx ON public.cond_terceirizados_vinculos (empresa_id);

-- Funcionários do prestador (valem para todos os condomínios atendidos)
CREATE TABLE IF NOT EXISTS public.cond_terceirizados_colaboradores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nome text NOT NULL,
  funcao text, rg text, cpf text, celular text, foto_url text,
  ativo boolean NOT NULL DEFAULT true,
  observacoes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cond_terc_colab_emp_idx ON public.cond_terceirizados_colaboradores (empresa_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_terceirizados_vinculos, public.cond_terceirizados_colaboradores TO authenticated;
GRANT ALL ON public.cond_terceirizados_vinculos, public.cond_terceirizados_colaboradores TO service_role;
ALTER TABLE public.cond_terceirizados_vinculos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cond_terceirizados_colaboradores ENABLE ROW LEVEL SECURITY;

-- Prestador visível = Master ou vinculado a algum condomínio que o usuário gerencia.
CREATE OR REPLACE FUNCTION public.cond_terc_empresa_visivel(p_emp uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.app_is_master() OR EXISTS (
    SELECT 1 FROM public.cond_terceirizados_vinculos v
     WHERE v.empresa_id = p_emp AND v.condominio_id IN (SELECT public.cond_empresas_visiveis()));
$$;
GRANT EXECUTE ON FUNCTION public.cond_terc_empresa_visivel(uuid) TO authenticated;

DROP POLICY IF EXISTS tercv_all ON public.cond_terceirizados_vinculos;
CREATE POLICY tercv_all ON public.cond_terceirizados_vinculos FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));

DROP POLICY IF EXISTS tercc_all ON public.cond_terceirizados_colaboradores;
CREATE POLICY tercc_all ON public.cond_terceirizados_colaboradores FOR ALL TO authenticated
  USING (public.cond_terc_empresa_visivel(empresa_id)) WITH CHECK (public.cond_terc_empresa_visivel(empresa_id));

-- Lista do condomínio: vínculo + dados vindos de EMPRESAS + funcionários
CREATE OR REPLACE FUNCTION public.cond_terc_listar(p_cond uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.app_is_master() OR p_cond IN (SELECT public.cond_empresas_visiveis())) THEN RAISE EXCEPTION 'Sem acesso a este condomínio'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'vinculo_id', v.id, 'vinculo_ativo', v.ativo, 'obs_acesso', v.obs_acesso,
    'atividade', v.atividade, 'contato', v.contato, 'telefone_contato', v.telefone_contato,
    'id', e.id, 'nome', e.nome, 'titulo', e.titulo, 'documento', e.cnpj_cpf, 'tipo_pessoa', e.tipo_pessoa,
    'telefone', e.telefone1, 'email', e.email, 'observacoes', e.observacoes, 'is_tenant', COALESCE(e.is_tenant,false),
    'colaboradores_lista', COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.nome) FROM public.cond_terceirizados_colaboradores c WHERE c.empresa_id = e.id), '[]'::jsonb)
  )) FROM public.cond_terceirizados_vinculos v JOIN public.empresas e ON e.id = v.empresa_id WHERE v.condominio_id = p_cond), '[]'::jsonb);
END $$;
GRANT EXECUTE ON FUNCTION public.cond_terc_listar(uuid) TO authenticated;

-- Busca de empresas já cadastradas (para reaproveitar sem duplicar)
CREATE OR REPLACE FUNCTION public.cond_terc_buscar_empresas(p_cond uuid, p_q text) RETURNS TABLE (id uuid, nome text, titulo text, documento text, telefone text, email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE d text := regexp_replace(coalesce(p_q,''),'\D','','g'); q text := '%' || lower(trim(coalesce(p_q,''))) || '%';
BEGIN
  IF NOT (public.app_is_master() OR p_cond IN (SELECT public.cond_empresas_visiveis())) THEN RAISE EXCEPTION 'Sem acesso a este condomínio'; END IF;
  IF length(trim(coalesce(p_q,''))) < 2 THEN RETURN; END IF;
  RETURN QUERY SELECT e.id, e.nome::text, e.titulo::text, e.cnpj_cpf::text, e.telefone1::text, e.email::text
    FROM public.empresas e
   WHERE e.id <> p_cond AND COALESCE(e.status, true)
     AND (lower(e.nome) LIKE q OR lower(coalesce(e.titulo,'')) LIKE q
          OR (length(d) >= 3 AND regexp_replace(coalesce(e.cnpj_cpf,''),'\D','','g') LIKE '%' || d || '%'))
   ORDER BY e.nome LIMIT 20;
END $$;
GRANT EXECUTE ON FUNCTION public.cond_terc_buscar_empresas(uuid, text) TO authenticated;

-- Salvar: cria/atualiza o prestador em EMPRESAS e o vínculo com o condomínio.
-- Reaproveita a empresa pelo CNPJ/CPF. Empresas operadoras (is_tenant) nunca são alteradas aqui.
CREATE OR REPLACE FUNCTION public.cond_terc_salvar(p_cond uuid, p_empresa uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_emp uuid := p_empresa; v_doc text := regexp_replace(coalesce(p->>'documento',''),'\D','','g');
        v_pai uuid; v_reap boolean := false; v_tenant boolean; v_vinc uuid;
BEGIN
  IF NOT (public.app_is_master() OR p_cond IN (SELECT public.cond_empresas_visiveis())) THEN RAISE EXCEPTION 'Sem acesso a este condomínio'; END IF;
  IF coalesce(trim(p->>'nome'),'') = '' AND v_emp IS NULL THEN RAISE EXCEPTION 'Informe o nome'; END IF;

  IF v_emp IS NULL AND length(v_doc) >= 11 THEN
    SELECT id INTO v_emp FROM public.empresas WHERE regexp_replace(coalesce(cnpj_cpf,''),'\D','','g') = v_doc LIMIT 1;
    v_reap := v_emp IS NOT NULL;
  END IF;

  IF v_emp IS NULL THEN
    SELECT COALESCE(empresa_pai_id, id) INTO v_pai FROM public.empresas WHERE id = p_cond;
    INSERT INTO public.empresas (empresa_pai_id, is_tenant, is_fornecedor, nome, titulo, cnpj_cpf, tipo_pessoa, email, telefone1, observacoes, status)
    VALUES (v_pai, false, true, trim(p->>'nome'), NULLIF(trim(p->>'titulo'),''), NULLIF(p->>'documento',''),
            COALESCE(NULLIF(p->>'tipo_pessoa',''),'Jurídica'), NULLIF(p->>'email',''), NULLIF(p->>'telefone',''), NULLIF(p->>'observacoes',''), true)
    RETURNING id INTO v_emp;
  ELSE
    SELECT COALESCE(is_tenant,false) INTO v_tenant FROM public.empresas WHERE id = v_emp;
    IF v_tenant IS NULL THEN RAISE EXCEPTION 'Empresa não encontrada'; END IF;
    IF NOT v_tenant AND NOT v_reap AND coalesce(trim(p->>'nome'),'') <> '' THEN
      UPDATE public.empresas SET is_fornecedor = true, nome = trim(p->>'nome'), titulo = NULLIF(trim(p->>'titulo'),''),
             cnpj_cpf = NULLIF(p->>'documento',''), tipo_pessoa = COALESCE(NULLIF(p->>'tipo_pessoa',''), tipo_pessoa),
             email = NULLIF(p->>'email',''), telefone1 = NULLIF(p->>'telefone',''), observacoes = NULLIF(p->>'observacoes',''), updated_at = now()
       WHERE id = v_emp;
    ELSIF NOT v_tenant THEN
      UPDATE public.empresas SET is_fornecedor = true WHERE id = v_emp;
    END IF;
  END IF;

  INSERT INTO public.cond_terceirizados_vinculos (condominio_id, empresa_id, atividade, contato, telefone_contato, obs_acesso, ativo)
  VALUES (p_cond, v_emp, NULLIF(p->>'atividade',''), NULLIF(p->>'contato',''), NULLIF(p->>'telefone_contato',''), NULLIF(p->>'obs_acesso',''), true)
  ON CONFLICT (condominio_id, empresa_id) DO UPDATE SET atividade = EXCLUDED.atividade, contato = EXCLUDED.contato,
     telefone_contato = EXCLUDED.telefone_contato, obs_acesso = EXCLUDED.obs_acesso, updated_at = now()
  RETURNING id INTO v_vinc;

  RETURN jsonb_build_object('empresa_id', v_emp, 'vinculo_id', v_vinc, 'reaproveitada', v_reap);
END $$;
GRANT EXECUTE ON FUNCTION public.cond_terc_salvar(uuid, uuid, jsonb) TO authenticated;

-- Menu (função filha de /condominios)
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Terceirizados', '/condominios/terceirizados', 'HardHat', false, 21, true, p.id
  FROM (SELECT id FROM public.funcoes WHERE path = '/condominios' AND funcoes_pai_id IS NULL LIMIT 1) p
 WHERE NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = '/condominios/terceirizados');
COMMIT;
NOTIFY pgrst, 'reload schema';
