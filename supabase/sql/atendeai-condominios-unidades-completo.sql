-- ============================================================================
-- Atende.ai — Condomínios: Unidade completa + Acessos + Vagas privativas + Sorteio
-- Rode DEPOIS de atendeai-vertical-condominios-fundacao.sql. Seguro para rodar mais de uma vez.
--  1. Moradores ficam em public.usuarios (e-mail obrigatório e único), SEM login até "Liberar acesso".
--  2. "Revogar acesso" apaga o login (auth.users) e mantém o cadastro em usuarios.
--  3. Papéis novos: prestador, colaborador, visitante da unidade; ocupação da unidade.
--  4. Pets, documentos, contatos de emergência, veículo ligado ao morador.
--  5. Vagas: modalidade privativa; rodadas de sorteio auditáveis.
--  6. Funções do menu lateral de Condomínios (controle por perfil).
-- ============================================================================
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ---------------------------------------------------------------------------
-- 1. usuarios pode existir sem login
-- ---------------------------------------------------------------------------
ALTER TABLE public.usuarios ADD COLUMN IF NOT EXISTS cpf text;
ALTER TABLE public.usuarios ADD COLUMN IF NOT EXISTS celular text;
ALTER TABLE public.usuarios ALTER COLUMN id SET DEFAULT gen_random_uuid();

DO $$
DECLARE r record;
BEGIN
  -- Remove FK usuarios.id -> auth.users (se existir) para o cadastro sobreviver sem login.
  FOR r IN
    SELECT c.conname FROM pg_constraint c
     WHERE c.conrelid = 'public.usuarios'::regclass AND c.contype = 'f'
       AND c.confrelid = 'auth.users'::regclass
  LOOP
    EXECUTE format('ALTER TABLE public.usuarios DROP CONSTRAINT %I', r.conname);
  END LOOP;
  -- Moradores não têm perfil de backoffice.
  BEGIN
    ALTER TABLE public.usuarios ALTER COLUMN perfil_id DROP NOT NULL;
  EXCEPTION WHEN undefined_column THEN NULL;
  END;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Vínculos: novos papéis e dados de prestador/parentesco
-- ---------------------------------------------------------------------------
ALTER TABLE public.cond_unidades_vinculos DROP CONSTRAINT IF EXISTS cond_unidades_vinculos_papel_check;
ALTER TABLE public.cond_unidades_vinculos ADD CONSTRAINT cond_unidades_vinculos_papel_check
  CHECK (papel IN ('proprietario','inquilino','familiar','preposto','prestador','colaborador','visitante'));
ALTER TABLE public.cond_unidades_vinculos ADD COLUMN IF NOT EXISTS lado text NOT NULL DEFAULT 'proprietario'
  CHECK (lado IN ('proprietario','inquilino'));
ALTER TABLE public.cond_unidades_vinculos ADD COLUMN IF NOT EXISTS parentesco text;
ALTER TABLE public.cond_unidades_vinculos ADD COLUMN IF NOT EXISTS prestador_funcao text;
ALTER TABLE public.cond_unidades_vinculos ADD COLUMN IF NOT EXISTS prestador_dias text[];
ALTER TABLE public.cond_unidades_vinculos ADD COLUMN IF NOT EXISTS prestador_hora_inicio time;
ALTER TABLE public.cond_unidades_vinculos ADD COLUMN IF NOT EXISTS prestador_hora_fim time;
ALTER TABLE public.cond_unidades_vinculos ADD COLUMN IF NOT EXISTS pode_ver_documentos boolean NOT NULL DEFAULT false;

-- Ocupação da unidade (nunca misturar proprietário com inquilino)
ALTER TABLE public.cond_unidades ADD COLUMN IF NOT EXISTS ocupacao text NOT NULL DEFAULT 'propria'
  CHECK (ocupacao IN ('propria','alugada','vazia'));

-- Veículo ligado a um morador
ALTER TABLE public.cond_unidades_veiculos ADD COLUMN IF NOT EXISTS usuario_id uuid REFERENCES public.usuarios(id) ON DELETE SET NULL;
ALTER TABLE public.cond_unidades_veiculos ADD COLUMN IF NOT EXISTS tipo text NOT NULL DEFAULT 'carro';
ALTER TABLE public.cond_unidades_veiculos ADD COLUMN IF NOT EXISTS ano text;
ALTER TABLE public.cond_unidades_veiculos ADD COLUMN IF NOT EXISTS descricao_livre text;

-- ---------------------------------------------------------------------------
-- 3. Pets, documentos e contatos de emergência
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cond_unidades_pets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cond_unidade_id uuid NOT NULL REFERENCES public.cond_unidades(id) ON DELETE CASCADE,
  nome text NOT NULL,
  especie text NOT NULL DEFAULT 'cachorro',
  raca text,
  porte text,
  cor text,
  foto_url text,
  observacoes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.cond_unidades_documentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cond_unidade_id uuid NOT NULL REFERENCES public.cond_unidades(id) ON DELETE CASCADE,
  titulo text NOT NULL,
  tipo text NOT NULL DEFAULT 'outro',
  arquivo_url text NOT NULL,
  visivel_inquilino boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.cond_unidades_contatos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cond_unidade_id uuid NOT NULL REFERENCES public.cond_unidades(id) ON DELETE CASCADE,
  nome text NOT NULL,
  parentesco text,
  telefone text NOT NULL,
  telefone2 text,
  observacoes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_unidades_pets, public.cond_unidades_documentos, public.cond_unidades_contatos TO authenticated;
GRANT ALL ON public.cond_unidades_pets, public.cond_unidades_documentos, public.cond_unidades_contatos TO service_role;
ALTER TABLE public.cond_unidades_pets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cond_unidades_documentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cond_unidades_contatos ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cond_unidades_pets','cond_unidades_documentos','cond_unidades_contatos'] LOOP
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I(cond_unidade_id)', t||'_unid_idx', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t||'_gestao', t);
    EXECUTE format($p$CREATE POLICY %I ON public.%I FOR ALL TO authenticated
      USING (public.app_is_master() OR cond_unidade_id IN (SELECT id FROM public.cond_unidades WHERE condominio_id IN (SELECT public.cond_empresas_visiveis())))
      WITH CHECK (public.app_is_master() OR cond_unidade_id IN (SELECT id FROM public.cond_unidades WHERE condominio_id IN (SELECT public.cond_empresas_visiveis())))$p$, t||'_gestao', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t||'_morador', t);
  END LOOP;
END $$;
CREATE POLICY cond_unidades_pets_morador ON public.cond_unidades_pets FOR SELECT TO authenticated
  USING (cond_unidade_id IN (SELECT public.cond_minhas_unidades()));
CREATE POLICY cond_unidades_contatos_morador ON public.cond_unidades_contatos FOR SELECT TO authenticated
  USING (cond_unidade_id IN (SELECT public.cond_minhas_unidades()));
-- Documentos: proprietário vê tudo; inquilino só os marcados como visíveis; demais só com pode_ver_documentos.
CREATE POLICY cond_unidades_documentos_morador ON public.cond_unidades_documentos FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.cond_unidades_vinculos v
                  WHERE v.cond_unidade_id = cond_unidades_documentos.cond_unidade_id
                    AND v.usuario_id = auth.uid() AND v.status
                    AND (v.papel = 'proprietario' OR v.pode_ver_documentos
                         OR (v.lado = 'inquilino' AND cond_unidades_documentos.visivel_inquilino))));

-- Bucket privado de documentos das unidades
INSERT INTO storage.buckets (id, name, public) VALUES ('cond-documentos','cond-documentos', false)
ON CONFLICT (id) DO NOTHING;
DROP POLICY IF EXISTS cond_docs_storage_rw ON storage.objects;
CREATE POLICY cond_docs_storage_rw ON storage.objects FOR ALL TO authenticated
  USING (bucket_id = 'cond-documentos') WITH CHECK (bucket_id = 'cond-documentos');

-- ---------------------------------------------------------------------------
-- 4. Moradores: cadastro/reuso por e-mail, liberar e revogar acesso
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cond_pode_gerir_unidade(p_unidade uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.app_is_master() OR EXISTS (
    SELECT 1 FROM public.cond_unidades u
     WHERE u.id = p_unidade AND u.condominio_id IN (SELECT public.cond_empresas_visiveis()))
$$;

-- Usuário-alvo só pode ser gerido por quem administra alguma unidade a que ele está vinculado.
CREATE OR REPLACE FUNCTION public.cond_pode_gerir_usuario(p_usuario uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.app_is_master() OR EXISTS (
    SELECT 1 FROM public.cond_unidades_vinculos v
      JOIN public.cond_unidades u ON u.id = v.cond_unidade_id
     WHERE v.usuario_id = p_usuario
       AND u.condominio_id IN (SELECT public.cond_empresas_visiveis()))
$$;

-- Cria (ou reaproveita pelo e-mail) a pessoa em usuarios e vincula à unidade.
CREATE OR REPLACE FUNCTION public.cond_morador_vincular(
  p_unidade uuid, p_nome text, p_email text, p_celular text, p_cpf text,
  p_papel text, p_lado text, p_extra jsonb DEFAULT '{}'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid; v_cond uuid; v_email text := lower(trim(p_email));
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Não autenticado'; END IF;
  IF NOT public.cond_pode_gerir_unidade(p_unidade) THEN RAISE EXCEPTION 'Sem permissão nesta unidade'; END IF;
  IF v_email IS NULL OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Informe um e-mail válido'; END IF;
  IF coalesce(trim(p_nome),'') = '' THEN RAISE EXCEPTION 'Informe o nome'; END IF;
  SELECT condominio_id INTO v_cond FROM public.cond_unidades WHERE id = p_unidade;

  SELECT id INTO v_uid FROM public.usuarios WHERE lower(email) = v_email;
  IF v_uid IS NULL THEN
    INSERT INTO public.usuarios (nome, email, celular, cpf, tipo_acesso, empresa_id)
    VALUES (trim(p_nome), v_email, nullif(p_celular,''), nullif(p_cpf,''), 'morador', v_cond)
    RETURNING id INTO v_uid;
  END IF;

  INSERT INTO public.cond_unidades_vinculos
    (cond_unidade_id, usuario_id, papel, lado, parentesco, prestador_funcao, is_residente, is_responsavel_financeiro)
  VALUES (p_unidade, v_uid, p_papel, coalesce(p_lado,'proprietario'),
    nullif(p_extra->>'parentesco',''), nullif(p_extra->>'prestador_funcao',''),
    p_papel NOT IN ('prestador','visitante','colaborador'),
    coalesce((p_extra->>'responsavel_financeiro')::boolean, false))
  ON CONFLICT ON CONSTRAINT cond_vinculo_unique DO NOTHING;
  RETURN v_uid;
END $$;

-- Pessoas vinculadas à unidade (somente nome/contato, sem expor usuários do sistema pai)
CREATE OR REPLACE FUNCTION public.cond_unidade_pessoas(p_unidade uuid)
RETURNS TABLE (usuario_id uuid, nome text, email text, celular text, cpf text, tem_acesso boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth AS $$
  SELECT u.id, u.nome, u.email, u.celular, u.cpf, EXISTS (SELECT 1 FROM auth.users a WHERE a.id = u.id)
    FROM public.usuarios u
   WHERE public.cond_pode_gerir_unidade(p_unidade)
     AND u.id IN (SELECT v.usuario_id FROM public.cond_unidades_vinculos v WHERE v.cond_unidade_id = p_unidade)
$$;

-- Liberar acesso: cria o login com o MESMO id do cadastro em usuarios.
CREATE OR REPLACE FUNCTION public.cond_liberar_acesso(p_usuario uuid, p_senha text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, extensions AS $$
DECLARE v_email text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Não autenticado'; END IF;
  IF NOT public.cond_pode_gerir_usuario(p_usuario) THEN RAISE EXCEPTION 'Sem permissão para este morador'; END IF;
  IF length(coalesce(p_senha,'')) < 6 THEN RAISE EXCEPTION 'A senha deve ter pelo menos 6 caracteres'; END IF;
  SELECT lower(email) INTO v_email FROM public.usuarios WHERE id = p_usuario;
  IF v_email IS NULL THEN RAISE EXCEPTION 'Cadastre um e-mail antes de liberar o acesso'; END IF;
  IF EXISTS (SELECT 1 FROM auth.users WHERE id = p_usuario) THEN RAISE EXCEPTION 'Este morador já tem acesso'; END IF;
  IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_email) THEN RAISE EXCEPTION 'Já existe um login com este e-mail'; END IF;

  INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new)
  VALUES ('00000000-0000-0000-0000-000000000000', p_usuario, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_senha, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', '');
  INSERT INTO auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  VALUES (p_usuario::text, p_usuario, jsonb_build_object('sub', p_usuario::text, 'email', v_email, 'email_verified', true),
    'email', now(), now(), now());
END $$;

-- Revogar acesso: apaga o login (derruba sessões) e mantém o cadastro em usuarios.
CREATE OR REPLACE FUNCTION public.cond_revogar_acesso(p_usuario uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Não autenticado'; END IF;
  IF p_usuario = auth.uid() THEN RAISE EXCEPTION 'Você não pode revogar o próprio acesso'; END IF;
  IF NOT public.cond_pode_gerir_usuario(p_usuario) THEN RAISE EXCEPTION 'Sem permissão para este morador'; END IF;
  IF NOT public.app_is_master() AND EXISTS (
       SELECT 1 FROM public.usuarios WHERE id = p_usuario AND coalesce(tipo_acesso,'backoffice') = 'backoffice') THEN
    RAISE EXCEPTION 'Usuários administrativos são geridos em Usuários';
  END IF;
  DELETE FROM auth.users WHERE id = p_usuario;
END $$;

REVOKE ALL ON FUNCTION public.cond_pode_gerir_unidade(uuid), public.cond_pode_gerir_usuario(uuid),
  public.cond_morador_vincular(uuid,text,text,text,text,text,text,jsonb), public.cond_unidade_pessoas(uuid),
  public.cond_liberar_acesso(uuid,text), public.cond_revogar_acesso(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.cond_pode_gerir_unidade(uuid), public.cond_pode_gerir_usuario(uuid),
  public.cond_morador_vincular(uuid,text,text,text,text,text,text,jsonb), public.cond_unidade_pessoas(uuid),
  public.cond_liberar_acesso(uuid,text), public.cond_revogar_acesso(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Vagas privativas e sorteio
-- ---------------------------------------------------------------------------
ALTER TABLE public.cond_vagas DROP CONSTRAINT IF EXISTS cond_vagas_modalidade_posse_check;
ALTER TABLE public.cond_vagas ADD CONSTRAINT cond_vagas_modalidade_posse_check
  CHECK (modalidade_posse IN ('privativa','escriturada','sorteada','rotativa','visitante'));
-- Privativa nunca entra em sorteio
UPDATE public.cond_vagas SET participa_sorteio = false WHERE modalidade_posse IN ('privativa','escriturada','visitante');

CREATE TABLE IF NOT EXISTS public.cond_sorteios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nome text NOT NULL,
  semente text NOT NULL,
  vigencia_inicio date,
  vigencia_fim date,
  status text NOT NULL DEFAULT 'simulado' CHECK (status IN ('simulado','homologado')),
  resultado jsonb NOT NULL DEFAULT '[]'::jsonb,
  criado_por uuid DEFAULT auth.uid(),
  homologado_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_sorteios TO authenticated;
GRANT ALL ON public.cond_sorteios TO service_role;
ALTER TABLE public.cond_sorteios ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_sorteios_gestao ON public.cond_sorteios;
CREATE POLICY cond_sorteios_gestao ON public.cond_sorteios FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));
-- Rodada homologada é imutável (auditoria)
CREATE OR REPLACE FUNCTION public.cond_sorteios_trava() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'homologado' THEN RAISE EXCEPTION 'Sorteio homologado não pode ser alterado'; END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
DROP TRIGGER IF EXISTS cond_sorteios_trava ON public.cond_sorteios;
CREATE TRIGGER cond_sorteios_trava BEFORE UPDATE OR DELETE ON public.cond_sorteios
FOR EACH ROW EXECUTE FUNCTION public.cond_sorteios_trava();

-- ---------------------------------------------------------------------------
-- 6. Funções do menu lateral (libere por perfil em Perfis)
-- ---------------------------------------------------------------------------
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT x.descricao, x.path, x.icone, false, x.ordem, true, p.id
  FROM (VALUES ('Estrutura & Unidades','/condominios/unidades','Building2',1),
               ('Garagem & Vagas','/condominios/vagas','ParkingSquare',2),
               ('Sorteio de Vagas','/condominios/sorteio','Shuffle',3)) AS x(descricao, path, icone, ordem)
  CROSS JOIN LATERAL (SELECT id FROM public.funcoes WHERE path = '/condominios' AND funcoes_pai_id IS NULL LIMIT 1) p
 WHERE NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = x.path);

COMMIT;
NOTIFY pgrst, 'reload schema';
