-- =====================================================================
-- Condomínios: fotos (pessoas, veículos, pets), edição de cadastro,
-- reaproveitamento por CPF e regra "morador pode alterar os próprios dados".
-- Rode no SQL Editor depois de atendeai-condominios-unidades-completo.sql.
-- =====================================================================

ALTER TABLE public.usuarios ADD COLUMN IF NOT EXISTS foto_url text;
ALTER TABLE public.cond_unidades_veiculos ADD COLUMN IF NOT EXISTS foto_url text;
ALTER TABLE public.cond_unidades_pets ADD COLUMN IF NOT EXISTS foto_url text;

-- Configuração por condomínio
CREATE TABLE IF NOT EXISTS public.cond_config (
  condominio_id uuid PRIMARY KEY,
  morador_edita_dados boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.cond_config ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.cond_config TO authenticated;
DROP POLICY IF EXISTS cond_config_gestao ON public.cond_config;
CREATE POLICY cond_config_gestao ON public.cond_config FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));

-- Vincular: reaproveita a pessoa pelo e-mail OU pelo CPF (corrige "usuarios_cpf_unico")
CREATE OR REPLACE FUNCTION public.cond_morador_vincular(
  p_unidade uuid, p_nome text, p_email text, p_celular text, p_cpf text,
  p_papel text, p_lado text, p_extra jsonb DEFAULT '{}'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid; v_cond uuid; v_email text := lower(trim(p_email));
        v_cpf text := nullif(regexp_replace(coalesce(p_cpf,''), '\D', '', 'g'), '');
        v_foto text := nullif(p_extra->>'foto_url','');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Não autenticado'; END IF;
  IF NOT public.cond_pode_gerir_unidade(p_unidade) THEN RAISE EXCEPTION 'Sem permissão nesta unidade'; END IF;
  IF v_email IS NULL OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Informe um e-mail válido'; END IF;
  IF coalesce(trim(p_nome),'') = '' THEN RAISE EXCEPTION 'Informe o nome'; END IF;
  SELECT condominio_id INTO v_cond FROM public.cond_unidades WHERE id = p_unidade;

  SELECT id INTO v_uid FROM public.usuarios WHERE lower(email) = v_email LIMIT 1;
  IF v_uid IS NULL AND v_cpf IS NOT NULL THEN
    SELECT id INTO v_uid FROM public.usuarios
     WHERE regexp_replace(coalesce(cpf,''), '\D', '', 'g') = v_cpf LIMIT 1;
  END IF;

  IF v_uid IS NULL THEN
    INSERT INTO public.usuarios (nome, email, celular, cpf, foto_url, tipo_acesso, empresa_id)
    VALUES (trim(p_nome), v_email, nullif(p_celular,''), nullif(p_cpf,''), v_foto, 'morador', v_cond)
    RETURNING id INTO v_uid;
  ELSE
    -- Pessoa já existe: só completa o que estiver vazio, nunca sobrescreve
    UPDATE public.usuarios SET
      celular = coalesce(nullif(celular,''), nullif(p_celular,'')),
      cpf = coalesce(nullif(cpf,''), nullif(p_cpf,'')),
      foto_url = coalesce(nullif(foto_url,''), v_foto)
     WHERE id = v_uid;
  END IF;

  IF EXISTS (SELECT 1 FROM public.cond_unidades_vinculos WHERE cond_unidade_id = p_unidade AND usuario_id = v_uid) THEN
    RAISE EXCEPTION 'Esta pessoa já está vinculada a esta unidade';
  END IF;

  INSERT INTO public.cond_unidades_vinculos
    (cond_unidade_id, usuario_id, papel, lado, parentesco, prestador_funcao, is_residente, is_responsavel_financeiro)
  VALUES (p_unidade, v_uid, p_papel, coalesce(p_lado,'proprietario'),
    nullif(p_extra->>'parentesco',''), nullif(p_extra->>'prestador_funcao',''),
    p_papel NOT IN ('prestador','visitante','colaborador'),
    coalesce((p_extra->>'responsavel_financeiro')::boolean, false));
  RETURN v_uid;
END $$;

-- Pessoas da unidade agora trazem a foto
DROP FUNCTION IF EXISTS public.cond_unidade_pessoas(uuid);
CREATE FUNCTION public.cond_unidade_pessoas(p_unidade uuid)
RETURNS TABLE (usuario_id uuid, nome text, email text, celular text, cpf text, foto_url text, tem_acesso boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth AS $$
  SELECT u.id, u.nome, u.email, u.celular, u.cpf, u.foto_url, EXISTS (SELECT 1 FROM auth.users a WHERE a.id = u.id)
    FROM public.usuarios u
   WHERE public.cond_pode_gerir_unidade(p_unidade)
     AND u.id IN (SELECT v.usuario_id FROM public.cond_unidades_vinculos v WHERE v.cond_unidade_id = p_unidade)
$$;

-- Editar cadastro: gestor sempre; o próprio morador só se o condomínio permitir
CREATE OR REPLACE FUNCTION public.cond_pessoa_atualizar(
  p_usuario uuid, p_nome text, p_celular text, p_cpf text, p_foto text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_cpf text := nullif(regexp_replace(coalesce(p_cpf,''), '\D', '', 'g'), '');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Não autenticado'; END IF;
  IF NOT public.cond_pode_gerir_usuario(p_usuario) THEN
    IF p_usuario <> auth.uid() OR NOT EXISTS (
      SELECT 1 FROM public.cond_unidades_vinculos v
        JOIN public.cond_unidades u ON u.id = v.cond_unidade_id
        JOIN public.cond_config c ON c.condominio_id = u.condominio_id
       WHERE v.usuario_id = p_usuario AND c.morador_edita_dados) THEN
      RAISE EXCEPTION 'Este condomínio não permite que o morador altere os próprios dados';
    END IF;
  END IF;
  IF NOT public.app_is_master() AND p_usuario <> auth.uid() AND EXISTS (
       SELECT 1 FROM public.usuarios WHERE id = p_usuario AND coalesce(tipo_acesso,'backoffice') = 'backoffice') THEN
    RAISE EXCEPTION 'Usuários administrativos são editados em Usuários';
  END IF;
  IF coalesce(trim(p_nome),'') = '' THEN RAISE EXCEPTION 'Informe o nome'; END IF;
  IF v_cpf IS NOT NULL AND EXISTS (SELECT 1 FROM public.usuarios
       WHERE id <> p_usuario AND regexp_replace(coalesce(cpf,''), '\D', '', 'g') = v_cpf) THEN
    RAISE EXCEPTION 'Este CPF já pertence a outra pessoa';
  END IF;
  UPDATE public.usuarios SET nome = trim(p_nome), celular = nullif(p_celular,''),
         cpf = nullif(p_cpf,''), foto_url = nullif(p_foto,'')
   WHERE id = p_usuario;
END $$;

REVOKE ALL ON FUNCTION public.cond_unidade_pessoas(uuid), public.cond_pessoa_atualizar(uuid,text,text,text,text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.cond_unidade_pessoas(uuid), public.cond_pessoa_atualizar(uuid,text,text,text,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
