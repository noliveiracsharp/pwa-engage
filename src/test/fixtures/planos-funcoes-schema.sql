CREATE SCHEMA auth;
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE TABLE empresas(id uuid PRIMARY KEY, nome text);
CREATE TABLE perfil(id uuid PRIMARY KEY, descricao text, ordem int4);
CREATE TABLE usuarios(id uuid PRIMARY KEY, nome text, email text, empresa_id uuid REFERENCES empresas(id), perfil_id uuid REFERENCES perfil(id));
CREATE TABLE funcoes(id uuid PRIMARY KEY, descricao text, path text);
CREATE TABLE itens(id uuid PRIMARY KEY, empresa_id uuid REFERENCES empresas(id), tipo text, descricao text);
