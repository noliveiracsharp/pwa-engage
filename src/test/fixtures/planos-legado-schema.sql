CREATE SCHEMA auth;
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE TABLE empresas(id uuid PRIMARY KEY, nome text);
CREATE TABLE perfil(id uuid PRIMARY KEY, descricao text, ordem int4);
CREATE TABLE usuarios(id uuid PRIMARY KEY, nome text, empresa_id uuid REFERENCES empresas(id), perfil_id uuid REFERENCES perfil(id));
CREATE FUNCTION app_usuario_empresa_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT empresa_id FROM usuarios WHERE id = auth.uid() $$;
CREATE TABLE funcoes(id uuid PRIMARY KEY, descricao text, path text, funcoes_pai_id uuid REFERENCES funcoes(id), status boolean DEFAULT true);
CREATE TABLE menu(id serial PRIMARY KEY, perfil_id uuid REFERENCES perfil(id), funcao_id uuid NOT NULL REFERENCES funcoes(id), can_read boolean);
CREATE TABLE itens(id uuid PRIMARY KEY, empresa_id uuid REFERENCES empresas(id), tipo text, descricao text);
CREATE TABLE itens_funcoes(item_id uuid REFERENCES itens(id) ON DELETE CASCADE, funcao_id uuid REFERENCES funcoes(id) ON DELETE CASCADE, PRIMARY KEY (item_id, funcao_id));

-- Cadastro antigo
CREATE TABLE planos_base(id uuid PRIMARY KEY, nome text, ia_inclusa boolean, ia_cota_mensal int4);
CREATE TABLE modulos_adicionais(id uuid PRIMARY KEY, nome text);
CREATE TABLE modulos_funcoes(modulo_id uuid REFERENCES modulos_adicionais(id), funcao_id uuid REFERENCES funcoes(id));
CREATE TABLE empresas_assinaturas(id uuid PRIMARY KEY, empresa_id uuid REFERENCES empresas(id), plano_base_id uuid REFERENCES planos_base(id));
CREATE TABLE empresas_assinaturas_modulos(assinatura_id uuid REFERENCES empresas_assinaturas(id), modulo_id uuid REFERENCES modulos_adicionais(id));
CREATE TABLE faturas(id serial PRIMARY KEY, assinatura_id uuid REFERENCES empresas_assinaturas(id), empresa_id uuid, valor numeric);
CREATE FUNCTION herdar_empresa_pai() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.empresa_id IS NULL AND TG_TABLE_NAME = 'faturas' THEN
    SELECT empresa_id INTO NEW.empresa_id FROM public.empresas_assinaturas WHERE id = NEW.assinatura_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_herdar_empresa BEFORE INSERT ON faturas FOR EACH ROW EXECUTE FUNCTION herdar_empresa_pai();
CREATE FUNCTION fn_lista_planos_base() RETURNS SETOF planos_base LANGUAGE sql STABLE AS $$ SELECT * FROM planos_base $$;

-- IA por empresa (como instalada hoje)
CREATE TABLE empresas_ia_config(empresa_id text PRIMARY KEY, modo text NOT NULL DEFAULT 'plataforma', provedor text NOT NULL DEFAULT 'openai', modelo text, chave text);
CREATE TABLE ia_uso(id bigserial PRIMARY KEY, empresa_id text NOT NULL, recurso text NOT NULL, origem text NOT NULL, criado_em timestamptz NOT NULL DEFAULT now());
CREATE FUNCTION ia_autorizar(_recurso text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE eid text := public.app_usuario_empresa_id()::text; cfg public.empresas_ia_config; inclusa boolean := false; cota integer; usado integer;
BEGIN
  IF eid IS NULL THEN RETURN jsonb_build_object('permitido', false, 'motivo', 'sem_empresa'); END IF;
  SELECT * INTO cfg FROM public.empresas_ia_config WHERE empresa_id = eid;
  IF cfg.modo = 'propria' AND coalesce(cfg.chave, '') <> '' THEN
    INSERT INTO public.ia_uso (empresa_id, recurso, origem) VALUES (eid, _recurso, 'propria');
    RETURN jsonb_build_object('permitido', true, 'origem', 'propria', 'chave', cfg.chave);
  END IF;
  SELECT coalesce(p.ia_inclusa, false), p.ia_cota_mensal INTO inclusa, cota
    FROM public.empresas_assinaturas a JOIN public.planos_base p ON p.id = a.plano_base_id WHERE a.empresa_id::text = eid LIMIT 1;
  SELECT count(*) INTO usado FROM public.ia_uso WHERE empresa_id = eid AND origem = 'plataforma';
  IF cota IS NOT NULL AND usado >= cota THEN RETURN jsonb_build_object('permitido', false, 'motivo', 'plano'); END IF;
  INSERT INTO public.ia_uso (empresa_id, recurso, origem) VALUES (eid, _recurso, 'plataforma');
  RETURN jsonb_build_object('permitido', true, 'origem', 'plataforma');
END $$;
