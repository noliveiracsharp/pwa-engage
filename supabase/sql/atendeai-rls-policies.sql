-- ============================================================
-- Atende.ai — Políticas de acesso (RLS) para todas as tabelas
-- Rode este script no SQL Editor do seu Supabase.
-- Libera leitura/escrita para usuários autenticados (authenticated).
-- Pode ser rodado várias vezes (idempotente).
-- ============================================================

-- --------------------------------------------------
-- 1. GRANTs para authenticated
-- --------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON public.empresas              TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.usuarios              TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.perfil                TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.clientes              TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.funcoes               TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.kanban                TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.kanban_nome           TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.kanban_etapas         TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.atendimentos          TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.empresas_instancias   TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.empresas_camposperson TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.clientes_camposperson  TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.empresas_notasrapidas TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.etiquetas           TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.menu                TO authenticated;
GRANT SELECT ON public.vw_menu_usuario_perfil TO authenticated;

-- --------------------------------------------------
-- 2. Ativa RLS em todas as tabelas (idempotente)
-- --------------------------------------------------
ALTER TABLE public.empresas              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usuarios              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.perfil                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clientes              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.funcoes               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kanban                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kanban_nome           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kanban_etapas         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.atendimentos          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.empresas_instancias   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.empresas_camposperson ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clientes_camposperson  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.empresas_notasrapidas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.etiquetas           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu                ENABLE ROW LEVEL SECURITY;

-- --------------------------------------------------
-- 3. Política única: usuário logado pode tudo
-- --------------------------------------------------
DROP POLICY IF EXISTS "auth_all" ON public.empresas;
DROP POLICY IF EXISTS "auth_all" ON public.usuarios;
DROP POLICY IF EXISTS "auth_all" ON public.perfil;
DROP POLICY IF EXISTS "auth_all" ON public.clientes;
DROP POLICY IF EXISTS "auth_all" ON public.funcoes;
DROP POLICY IF EXISTS "auth_all" ON public.kanban;
DROP POLICY IF EXISTS "auth_all" ON public.kanban_nome;
DROP POLICY IF EXISTS "auth_all" ON public.kanban_etapas;
DROP POLICY IF EXISTS "auth_all" ON public.atendimentos;
DROP POLICY IF EXISTS "auth_all" ON public.empresas_instancias;
DROP POLICY IF EXISTS "auth_all" ON public.empresas_camposperson;
DROP POLICY IF EXISTS "auth_all" ON public.clientes_camposperson;
DROP POLICY IF EXISTS "auth_all" ON public.empresas_notasrapidas;
DROP POLICY IF EXISTS "auth_all" ON public.etiquetas;
DROP POLICY IF EXISTS "auth_all" ON public.menu;

CREATE POLICY "auth_all" ON public.empresas              FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth_all" ON public.usuarios              FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth_all" ON public.perfil                FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth_all" ON public.clientes              FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth_all" ON public.funcoes               FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth_all" ON public.kanban                FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth_all" ON public.kanban_nome           FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth_all" ON public.kanban_etapas         FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth_all" ON public.atendimentos          FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth_all" ON public.empresas_instancias   FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth_all" ON public.empresas_camposperson FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth_all" ON public.clientes_camposperson  FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth_all" ON public.empresas_notasrapidas FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth_all" ON public.etiquetas           FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "auth_all" ON public.menu                FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- --------------------------------------------------
-- 4. Realtime (idempotente — não dá erro se já existir)
-- --------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'empresas','clientes','usuarios','funcoes','perfil','menu',
    'kanban','kanban_nome','kanban_etapas','atendimentos',
    'empresas_instancias','empresas_camposperson','clientes_camposperson','empresas_notasrapidas','etiquetas'
  ]
  LOOP
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', t);
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      END IF;
    END IF;
  END LOOP;
END $$;

-- --------------------------------------------------
-- 5. Storage: bucket público "avatars"
-- --------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('avatars', 'avatars', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "avatars_auth_all" ON storage.objects;
CREATE POLICY "avatars_auth_all" ON storage.objects
FOR ALL TO authenticated
USING (bucket_id = 'avatars')
WITH CHECK (bucket_id = 'avatars');

-- ============================================================
-- Módulo de Itens: unidade_medida, centro_custo, itens_marcas, itens
-- ============================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['unidade_medida','centro_custo','itens_marcas','itens'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=t) THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
      EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('DROP POLICY IF EXISTS "auth_all" ON public.%I', t);
      EXECUTE format('CREATE POLICY "auth_all" ON public.%I FOR ALL TO authenticated USING (true) WITH CHECK (true)', t);
      EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', t);
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename=t
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      END IF;
    END IF;
  END LOOP;
END $$;
