CREATE SCHEMA auth;
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE TABLE empresas(id uuid PRIMARY KEY, nome text, empresa_pai_id uuid, administradora_id uuid);
CREATE TABLE perfil(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), descricao text, ordem int4, status boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz, criado_por uuid, alterado_por uuid,
  empresa_id uuid REFERENCES empresas(id) ON DELETE CASCADE, vertical text NOT NULL DEFAULT 'geral');
CREATE TABLE usuarios(id uuid PRIMARY KEY, nome text, email text, empresa_id uuid REFERENCES empresas(id), perfil_id uuid REFERENCES perfil(id));
CREATE TABLE funcoes(id uuid PRIMARY KEY, path text);
CREATE TABLE menu(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), perfil_id uuid NOT NULL REFERENCES perfil(id) ON DELETE CASCADE,
  funcoes_id uuid NOT NULL REFERENCES funcoes(id) ON DELETE CASCADE, can_read boolean, can_create boolean, can_update boolean,
  can_delete boolean, status boolean, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE perfil_kanban(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, perfil_id uuid NOT NULL REFERENCES perfil(id) ON DELETE CASCADE,
  kanban_nome_id uuid NOT NULL, UNIQUE (perfil_id, kanban_nome_id));
