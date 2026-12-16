-- =====================================================================
-- ConectCon HUB — Perfis de acesso por empresa + importação dos perfis padrão
-- Rode inteiro no SQL Editor. Idempotente: pode rodar mais de uma vez.
--
--   empresa_id = <empresa/condomínio>  => perfil DAQUELA empresa ou condomínio
--   empresa_id IS NULL                 => MODELO do sistema (só o Master altera;
--                                         cada empresa/condomínio usa uma cópia)
--        vertical 'geral'      = modelos corporativos (Administrador, Financeiro...)
--        vertical 'condominio' = Síndico, Conselho, Portaria e Morador
--   ordem = 0                          => Master
--
-- O que este script faz, em uma única transação:
--   1. Os perfis corporativos atuais passam a ser da ConectCon, com o MESMO id:
--      usuários, permissões (menu) e quadros Kanban dela ficam como estão.
--   2. Cria um modelo (cópia com as mesmas permissões) de cada um deles.
--      Síndico, Conselho, Portaria e Morador já são modelos e continuam sendo.
--   3. Todo usuário que usava um modelo ou um perfil de outra empresa ganha uma
--      cópia na própria empresa/condomínio, com as mesmas permissões.
--   4. Travas: perfil e permissões (menu) só são alterados pela própria empresa,
--      por quem cadastrou/administra o condomínio ou pelo Master.
--   5. fn_perfis_importar_padroes: botão "Importar perfis padrão".
-- =====================================================================
BEGIN;

ALTER TABLE public.perfil ADD COLUMN IF NOT EXISTS empresa_id uuid REFERENCES public.empresas(id) ON DELETE CASCADE;
ALTER TABLE public.perfil ADD COLUMN IF NOT EXISTS status boolean NOT NULL DEFAULT true;
ALTER TABLE public.perfil ADD COLUMN IF NOT EXISTS vertical text NOT NULL DEFAULT 'geral';
-- Perfil gestor (conectcon-perfil-gestor.sql): quem já existe continua vendo tudo.
ALTER TABLE public.perfil ADD COLUMN IF NOT EXISTS is_gestor boolean NOT NULL DEFAULT true;
CREATE INDEX IF NOT EXISTS perfil_empresa_idx ON public.perfil (empresa_id);

-- ---------------------------------------------------------------------
-- Apoio
-- ---------------------------------------------------------------------
-- SQL Editor ou chave de serviço (sem usuário logado).
CREATE OR REPLACE FUNCTION public._perfis_interno() RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT auth.uid() IS NULL AND (
    session_user IN ('postgres', 'supabase_admin')
    OR coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
                nullif(current_setting('request.jwt.claim.role', true), ''), '') = 'service_role');
$$;

-- Usuário logado: empresa, perfil, nível e se é Master.
CREATE OR REPLACE FUNCTION public._perfis_usuario()
RETURNS TABLE (empresa_id uuid, perfil_id uuid, ordem integer, master boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.empresa_id, u.perfil_id, p.ordem::integer,
         coalesce(p.ordem = 0 OR p.descricao ILIKE '%master%', false)
    FROM public.usuarios u
    LEFT JOIN public.perfil p ON p.id = u.perfil_id
   WHERE auth.uid() IS NOT NULL
     AND (u.id::text = auth.uid()::text
          OR to_jsonb(u) ->> 'auth_user_id' = auth.uid()::text
          OR lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')))
   ORDER BY (u.id::text = auth.uid()::text) DESC
   LIMIT 1;
$$;

-- A empresa do usuário responde por esta empresa: é ela mesma, quem a cadastrou ou quem a administra.
CREATE OR REPLACE FUNCTION public._perfis_gere(p_empresa uuid, p_do_usuario uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_empresa IS NOT NULL AND p_do_usuario IS NOT NULL AND (
    p_empresa = p_do_usuario
    OR EXISTS (SELECT 1 FROM public.empresas e
                WHERE e.id = p_empresa
                  AND p_do_usuario::text IN (to_jsonb(e) ->> 'empresa_pai_id', to_jsonb(e) ->> 'administradora_id')));
$$;

-- Usuário logado pode gerir os perfis desta empresa/condomínio (usado nas políticas).
CREATE OR REPLACE FUNCTION public._perfis_pode_gerir(p_empresa uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT u.master OR public._perfis_gere(p_empresa, u.empresa_id) FROM public._perfis_usuario() u), false);
$$;

-- Vertical do perfil (mesma regra de src/lib/perfil-vertical.ts).
CREATE OR REPLACE FUNCTION public._perfis_vertical(p_ordem integer, p_vertical text, p_descricao text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN coalesce(p_ordem, 1) = 0 OR p_vertical = 'global' THEN 'global'
    WHEN p_vertical = 'condominio' THEN 'condominio'
    WHEN lower(btrim(coalesce(p_descricao, ''))) IN ('síndico','sindico','subsíndico','subsindico','conselho',
                                                    'conselheiro','portaria','porteiro','morador') THEN 'condominio'
    ELSE 'geral' END;
$$;

-- Copia as permissões (menu) de um perfil para outro, sem duplicar funções.
CREATE OR REPLACE FUNCTION public._perfis_copiar_menu(p_de uuid, p_para uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_fn text; v_cols text; v_id_col text := ''; v_id_val text := ''; v_n integer := 0;
BEGIN
  IF p_de IS NULL OR p_para IS NULL OR p_de = p_para OR to_regclass('public.menu') IS NULL THEN RETURN 0; END IF;
  SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.menu'::regclass
                             AND attname = 'funcoes_id' AND NOT attisdropped)
              THEN 'funcoes_id' ELSE 'funcao_id' END INTO v_fn;
  SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_cols
    FROM pg_attribute a
   WHERE a.attrelid = 'public.menu'::regclass AND a.attnum > 0 AND NOT a.attisdropped
     AND a.attgenerated = '' AND a.attidentity = ''
     AND a.attname NOT IN ('id', 'perfil_id', 'created_at', 'updated_at');
  -- id sem valor automático: gera aqui.
  IF EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = 'public.menu'::regclass AND a.attname = 'id'
               AND NOT a.attisdropped AND a.attidentity = '' AND a.atttypid = 'uuid'::regtype
               AND NOT EXISTS (SELECT 1 FROM pg_attrdef d WHERE d.adrelid = a.attrelid AND d.adnum = a.attnum)) THEN
    v_id_col := 'id, '; v_id_val := 'gen_random_uuid(), ';
  END IF;
  PERFORM set_config('perfis.interno', '1', true);
  EXECUTE format(
    'INSERT INTO public.menu (%3$sperfil_id, %1$s) SELECT %4$s$2, %1$s FROM public.menu m
      WHERE m.perfil_id = $1
        AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = $2 AND x.%2$I = m.%2$I)',
    v_cols, v_fn, v_id_col, v_id_val) USING p_de, p_para;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM set_config('perfis.interno', '', true);
  RETURN v_n;
END $$;

-- Cópia de um perfil (com permissões) para uma empresa; NULL = modelo do sistema.
-- Se a empresa já tem um perfil com o mesmo nome, devolve o existente sem mexer nele.
CREATE OR REPLACE FUNCTION public._perfis_clonar(p_origem uuid, p_empresa uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o public.perfil%ROWTYPE; v_id uuid;
BEGIN
  SELECT * INTO o FROM public.perfil WHERE id = p_origem;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT id INTO v_id FROM public.perfil
   WHERE empresa_id IS NOT DISTINCT FROM p_empresa AND id <> p_origem
     AND coalesce(ordem, 1) > 0
     AND lower(btrim(descricao)) = lower(btrim(o.descricao))
   ORDER BY ordem LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  INSERT INTO public.perfil (descricao, ordem, status, vertical, empresa_id, is_gestor)
  VALUES (o.descricao, o.ordem, coalesce(o.status, true),
          public._perfis_vertical(o.ordem::integer, o.vertical, o.descricao), p_empresa, coalesce(o.is_gestor, false))
  RETURNING id INTO v_id;
  PERFORM public._perfis_copiar_menu(p_origem, v_id);
  RETURN v_id;
END $$;

-- Perfil equivalente dentro da empresa/condomínio: o próprio, o de mesmo nome ou uma cópia nova.
-- O Master nunca é copiado.
CREATE OR REPLACE FUNCTION public._perfis_da_empresa(p_perfil uuid, p_empresa uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o public.perfil%ROWTYPE; v_vertical text; v_id uuid; v_modelo uuid;
BEGIN
  IF p_perfil IS NULL OR p_empresa IS NULL THEN RETURN p_perfil; END IF;
  SELECT * INTO o FROM public.perfil WHERE id = p_perfil;
  IF NOT FOUND THEN RETURN p_perfil; END IF;
  v_vertical := public._perfis_vertical(o.ordem::integer, o.vertical, o.descricao);
  IF v_vertical = 'global' OR o.empresa_id = p_empresa THEN RETURN p_perfil; END IF;
  SELECT id INTO v_id FROM public.perfil
   WHERE empresa_id = p_empresa AND lower(btrim(descricao)) = lower(btrim(o.descricao))
   ORDER BY ordem LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  -- Perfil de outra empresa: prefere o modelo de mesmo nome, para não copiar ajustes alheios.
  IF o.empresa_id IS NOT NULL THEN
    SELECT id INTO v_modelo FROM public.perfil
     WHERE empresa_id IS NULL AND coalesce(ordem, 1) > 0 AND lower(btrim(descricao)) = lower(btrim(o.descricao))
     ORDER BY ordem LIMIT 1;
  END IF;
  RETURN public._perfis_clonar(coalesce(v_modelo, p_perfil), p_empresa);
END $$;

-- ---------------------------------------------------------------------
-- 1 a 3. Migração dos perfis atuais
-- ---------------------------------------------------------------------
DO $$
DECLARE
  v_hub constant uuid := '04b99b3f-d612-499e-992f-572efcf30017';
  p record; r record; t record; v_novo uuid; v_modelos integer := 0; v_copias integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = v_hub) THEN
    RAISE NOTICE 'Empresa ConectCon (%) não encontrada: perfis atuais mantidos como estão.', v_hub;
    RETURN;
  END IF;
  PERFORM set_config('perfis.interno', '1', true);

  -- Perfis corporativos sem empresa passam a ser da ConectCon (mesmo id) e ganham um modelo.
  FOR p IN SELECT * FROM public.perfil x
            WHERE x.empresa_id IS NULL
              AND public._perfis_vertical(x.ordem::integer, x.vertical, x.descricao) = 'geral'
            ORDER BY x.ordem
  LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.perfil y WHERE y.empresa_id = v_hub
                            AND lower(btrim(y.descricao)) = lower(btrim(p.descricao)));
    UPDATE public.perfil SET empresa_id = v_hub WHERE id = p.id;
    PERFORM public._perfis_clonar(p.id, NULL);
    v_modelos := v_modelos + 1;
  END LOOP;

  -- Quem usa um modelo (ex.: Morador, Síndico) ou um perfil de outra empresa passa a usar
  -- a cópia da própria empresa/condomínio.
  FOR r IN SELECT DISTINCT u.perfil_id, u.empresa_id
             FROM public.usuarios u JOIN public.perfil x ON x.id = u.perfil_id
            WHERE u.empresa_id IS NOT NULL AND x.empresa_id IS DISTINCT FROM u.empresa_id
              AND public._perfis_vertical(x.ordem::integer, x.vertical, x.descricao) <> 'global'
  LOOP
    v_novo := public._perfis_da_empresa(r.perfil_id, r.empresa_id);
    CONTINUE WHEN v_novo IS NULL OR v_novo = r.perfil_id;
    UPDATE public.usuarios SET perfil_id = v_novo WHERE perfil_id = r.perfil_id AND empresa_id = r.empresa_id;
    v_copias := v_copias + 1;
    -- Demais tabelas da empresa que guardam o perfil (ex.: acesso aos quadros Kanban).
    FOR t IN SELECT c.table_name FROM information_schema.columns c
              JOIN information_schema.tables tb ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
             WHERE c.table_schema = 'public' AND c.column_name = 'perfil_id' AND tb.table_type = 'BASE TABLE'
               AND c.table_name NOT IN ('usuarios', 'menu', 'perfil')
               AND EXISTS (SELECT 1 FROM information_schema.columns e WHERE e.table_schema = 'public'
                             AND e.table_name = c.table_name AND e.column_name = 'empresa_id')
    LOOP
      BEGIN
        EXECUTE format('UPDATE public.%I SET perfil_id = $1 WHERE perfil_id = $2 AND empresa_id::text = $3::text', t.table_name)
          USING v_novo, r.perfil_id, r.empresa_id;
      EXCEPTION WHEN unique_violation THEN
        EXECUTE format('DELETE FROM public.%I WHERE perfil_id = $1 AND empresa_id::text = $2::text', t.table_name)
          USING r.perfil_id, r.empresa_id;
      END;
    END LOOP;
  END LOOP;

  PERFORM set_config('perfis.interno', '', true);
  RAISE NOTICE 'Perfis da ConectCon: % | cópias criadas para outras empresas: %', v_modelos, v_copias;
END $$;

-- ---------------------------------------------------------------------
-- 4. Travas
-- ---------------------------------------------------------------------
-- O usuário sempre usa um perfil da própria empresa/condomínio (ou o Master).
-- Roda por último (zz) para valer também sobre o perfil Morador atribuído automaticamente.
CREATE OR REPLACE FUNCTION public._perfis_usuario_ajustar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.perfil_id IS NOT NULL AND NEW.empresa_id IS NOT NULL THEN
    NEW.perfil_id := public._perfis_da_empresa(NEW.perfil_id, NEW.empresa_id);
    PERFORM set_config('perfis.interno', '', true);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_usuarios_perfil_empresa ON public.usuarios;
DROP TRIGGER IF EXISTS trg_usuarios_zz_perfil_empresa ON public.usuarios;
CREATE TRIGGER trg_usuarios_zz_perfil_empresa BEFORE INSERT OR UPDATE OF perfil_id, empresa_id ON public.usuarios
  FOR EACH ROW EXECUTE FUNCTION public._perfis_usuario_ajustar();

-- Permissões (menu): cada empresa altera só as dos seus perfis e dos condomínios que cadastrou
-- ou administra; o Master altera todas.
CREATE OR REPLACE FUNCTION public._perfis_menu_guardar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_linha jsonb; v_perfil uuid; v_emp uuid; u record;
BEGIN
  IF TG_OP = 'DELETE' THEN v_linha := to_jsonb(OLD); ELSE v_linha := to_jsonb(NEW); END IF;
  IF current_setting('perfis.interno', true) = '1' OR public._perfis_interno() THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF; RETURN NEW;
  END IF;
  SELECT * INTO u FROM public._perfis_usuario();
  v_perfil := (v_linha ->> 'perfil_id')::uuid;
  SELECT empresa_id INTO v_emp FROM public.perfil WHERE id = v_perfil;
  IF coalesce(u.master, false)
     OR NOT FOUND                                   -- perfil sendo excluído (cascata)
     OR public._perfis_gere(v_emp, u.empresa_id)
     OR (TG_OP = 'DELETE' AND NOT EXISTS (           -- função sendo excluída (cascata)
           SELECT 1 FROM public.funcoes f
            WHERE f.id::text = coalesce(v_linha ->> 'funcoes_id', v_linha ->> 'funcao_id')))
  THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF; RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Somente o perfil Master altera permissões de modelos do sistema ou de perfis de outra empresa.'
    USING ERRCODE = '42501';
END $$;
DROP TRIGGER IF EXISTS trg_menu_escopo_empresa ON public.menu;
CREATE TRIGGER trg_menu_escopo_empresa BEFORE INSERT OR UPDATE OR DELETE ON public.menu
  FOR EACH ROW EXECUTE FUNCTION public._perfis_menu_guardar();

-- O nome "Morador" é usado pelas regras de privacidade dos moradores: não pode ser trocado.
CREATE OR REPLACE FUNCTION public._perfis_proteger_morador() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF lower(btrim(coalesce(OLD.descricao, ''))) = 'morador' AND lower(btrim(coalesce(NEW.descricao, ''))) <> 'morador'
     AND NOT public._perfis_interno() THEN
    RAISE EXCEPTION 'O perfil Morador não pode ser renomeado: as regras de privacidade dos moradores dependem desse nome.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_perfil_proteger_morador ON public.perfil;
CREATE TRIGGER trg_perfil_proteger_morador BEFORE UPDATE OF descricao ON public.perfil
  FOR EACH ROW EXECUTE FUNCTION public._perfis_proteger_morador();

-- Políticas que se somam às existentes:
-- cada usuário sempre lê o próprio perfil...
DROP POLICY IF EXISTS perfil_leitura_proprio ON public.perfil;
CREATE POLICY perfil_leitura_proprio ON public.perfil FOR SELECT TO authenticated
  USING (id = (SELECT x.perfil_id FROM public._perfis_usuario() x));
-- ...e a empresa gere os perfis dos condomínios que cadastrou ou administra.
DROP POLICY IF EXISTS perfil_gestao_carteira ON public.perfil;
CREATE POLICY perfil_gestao_carteira ON public.perfil FOR ALL TO authenticated
  USING (empresa_id IS NOT NULL AND public._perfis_pode_gerir(empresa_id))
  WITH CHECK (empresa_id IS NOT NULL AND public._perfis_pode_gerir(empresa_id));

-- ---------------------------------------------------------------------
-- 5. Importar os perfis padrão para uma empresa
-- ---------------------------------------------------------------------
-- p_vertical: 'geral' (empresa), 'condominio' (Síndico, Conselho, Portaria, Morador) ou NULL (todos).
DROP FUNCTION IF EXISTS public.fn_perfis_importar_padroes(uuid);
CREATE OR REPLACE FUNCTION public.fn_perfis_importar_padroes(p_empresa uuid, p_vertical text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u record; m record; v_nivel integer := 1; v_criados text[] := '{}'; v_existentes integer := 0;
BEGIN
  IF p_empresa IS NULL OR NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa) THEN
    RAISE EXCEPTION 'Empresa não encontrada.';
  END IF;
  IF p_vertical IS NOT NULL AND p_vertical NOT IN ('geral', 'condominio') THEN
    RAISE EXCEPTION 'Vertical inválida.';
  END IF;
  IF NOT public._perfis_interno() THEN
    SELECT * INTO u FROM public._perfis_usuario();
    IF NOT coalesce(u.master, false) THEN
      IF NOT public._perfis_gere(p_empresa, u.empresa_id) OR NOT EXISTS (
           SELECT 1 FROM public.menu mn JOIN public.funcoes f
               ON f.id::text = coalesce(to_jsonb(mn) ->> 'funcoes_id', to_jsonb(mn) ->> 'funcao_id')
            WHERE mn.perfil_id = u.perfil_id AND f.path = '/perfil' AND mn.can_create IS TRUE) THEN
        RAISE EXCEPTION 'Sem permissão para importar perfis nesta empresa.' USING ERRCODE = '42501';
      END IF;
      v_nivel := greatest(coalesce(u.ordem, 1), 1);  -- nunca acima do próprio nível
    END IF;
  END IF;

  FOR m IN SELECT * FROM public.perfil x
            WHERE x.empresa_id IS NULL AND coalesce(x.ordem, 1) >= v_nivel AND x.status IS DISTINCT FROM false
              AND public._perfis_vertical(x.ordem::integer, x.vertical, x.descricao)
                  IN (coalesce(p_vertical, 'geral'), coalesce(p_vertical, 'condominio'))
            ORDER BY x.ordem, x.descricao
  LOOP
    IF EXISTS (SELECT 1 FROM public.perfil y WHERE y.empresa_id = p_empresa
                 AND lower(btrim(y.descricao)) = lower(btrim(m.descricao))) THEN
      v_existentes := v_existentes + 1;
    ELSE
      PERFORM public._perfis_clonar(m.id, p_empresa);
      v_criados := v_criados || m.descricao;
    END IF;
  END LOOP;
  PERFORM set_config('perfis.interno', '', true);
  RETURN jsonb_build_object('criados', cardinality(v_criados), 'existentes', v_existentes, 'nomes', to_jsonb(v_criados));
END $$;

REVOKE ALL ON FUNCTION public._perfis_vertical(integer, text, text), public._perfis_gere(uuid, uuid),
  public._perfis_copiar_menu(uuid, uuid), public._perfis_clonar(uuid, uuid), public._perfis_da_empresa(uuid, uuid),
  public._perfis_usuario_ajustar(), public._perfis_menu_guardar() FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public._perfis_interno(), public._perfis_usuario(), public._perfis_pode_gerir(uuid),
  public.fn_perfis_importar_padroes(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public._perfis_interno(), public._perfis_usuario(), public._perfis_pode_gerir(uuid),
  public.fn_perfis_importar_padroes(uuid, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Conferência: perfis por empresa, com a quantidade de usuários e de permissões.
SELECT coalesce(e.nome, CASE WHEN p.ordem = 0 THEN 'MASTER' ELSE 'MODELO DO SISTEMA' END) AS dono,
       public._perfis_vertical(p.ordem::integer, p.vertical, p.descricao) AS vertical,
       p.descricao, p.ordem,
       (SELECT count(*) FROM public.usuarios u WHERE u.perfil_id = p.id) AS usuarios,
       (SELECT count(*) FROM public.menu m WHERE m.perfil_id = p.id) AS permissoes
  FROM public.perfil p LEFT JOIN public.empresas e ON e.id = p.empresa_id
 ORDER BY (p.empresa_id IS NULL), e.nome, p.ordem, p.descricao;
