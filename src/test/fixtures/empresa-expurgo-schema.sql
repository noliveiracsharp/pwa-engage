CREATE SCHEMA auth;
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, banned_until timestamptz);
CREATE TABLE auth.sessions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE);
CREATE TABLE empresas(id uuid PRIMARY KEY, nome text, cnpj_cpf text, is_tenant boolean DEFAULT false, is_cliente boolean DEFAULT false,
  status boolean DEFAULT true, empresa_pai_id uuid REFERENCES empresas(id), administradora_id uuid REFERENCES empresas(id) ON DELETE SET NULL);
CREATE TABLE perfil(id uuid PRIMARY KEY, descricao text, ordem int, empresa_id uuid REFERENCES empresas(id));
CREATE TABLE usuarios(id uuid PRIMARY KEY, nome text, email text, empresa_id uuid REFERENCES empresas(id), perfil_id uuid REFERENCES perfil(id));
CREATE TABLE financeiro_titulos(id uuid PRIMARY KEY, empresa_id uuid NOT NULL REFERENCES empresas(id), parceiro_id uuid REFERENCES empresas(id),
  valor numeric, criado_por uuid REFERENCES usuarios(id));
CREATE TABLE financeiro_baixas(id uuid PRIMARY KEY, titulo_id uuid NOT NULL REFERENCES financeiro_titulos(id), valor numeric);
CREATE TABLE atendimentos(id uuid PRIMARY KEY, empresa_id uuid NOT NULL REFERENCES empresas(id), empresa_cliente_id uuid, atendente_id uuid REFERENCES usuarios(id) ON DELETE SET NULL);
CREATE TABLE kanban_cards(id uuid PRIMARY KEY, empresa_id text NOT NULL, titulo text);
CREATE TABLE auditoria_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, tabela text);
CREATE FUNCTION trava_kanban() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'cartão protegido'; END $$;
CREATE TRIGGER kanban_trava BEFORE DELETE ON kanban_cards FOR EACH ROW EXECUTE FUNCTION trava_kanban();
CREATE FUNCTION auditar() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO auditoria_logs(empresa_id, tabela) VALUES (OLD.empresa_id, TG_TABLE_NAME); RETURN OLD; END $$;
CREATE TRIGGER trg_auditoria AFTER DELETE ON financeiro_titulos FOR EACH ROW EXECUTE FUNCTION auditar();
CREATE TABLE cond_unidades(id uuid PRIMARY KEY, condominio_id uuid NOT NULL REFERENCES empresas(id) ON DELETE CASCADE, numero text);
CREATE TABLE cond_unidades_vinculos(id uuid PRIMARY KEY, cond_unidade_id uuid NOT NULL REFERENCES cond_unidades(id), usuario_id uuid NOT NULL REFERENCES usuarios(id));
CREATE TABLE cond_chaves(id uuid PRIMARY KEY, condominio_id uuid NOT NULL REFERENCES empresas(id), portador_id uuid NOT NULL REFERENCES usuarios(id));
CREATE TABLE plano_contas(id uuid PRIMARY KEY, empresa_id uuid REFERENCES empresas(id), pai_id uuid REFERENCES plano_contas(id));
GRANT USAGE ON SCHEMA public, auth TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO authenticated;
