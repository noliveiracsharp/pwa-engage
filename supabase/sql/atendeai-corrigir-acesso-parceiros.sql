-- Atende.ai — Corrige acesso após unificar Parceiros em Empresas
-- Sintomas: Parceiros vazio, Oferta sem clientes, Produtos preso em "Carregando…".
-- Rode inteiro no SQL Editor. Não altera nenhum dado, só regras de acesso.

BEGIN;

-- 1) Leitura de filiais considera somente empresas operadoras (ignora os 137 parceiros)
CREATE OR REPLACE FUNCTION public.app_empresas_leitura()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT array(
    SELECT e.id::uuid FROM public.empresas e
    WHERE e.is_tenant = true
      AND (e.id::text = public.app_usuario_empresa_id()::text
           OR e.empresa_pai_id::text = public.app_usuario_empresa_id()::text)
  )
$$;
GRANT EXECUTE ON FUNCTION public.app_empresas_leitura() TO authenticated;

-- 2) Empresas: usuário vê/edita a própria empresa e os parceiros (clientes/fornecedores) dela.
--    Filiais operadoras continuam protegidas; Master acessa tudo.
DROP POLICY IF EXISTS isolamento_empresa ON public.empresas;
CREATE POLICY isolamento_empresa ON public.empresas AS RESTRICTIVE FOR ALL TO authenticated
  USING (
    public.app_is_master()
    OR id::text = public.app_usuario_empresa_id()::text
    OR (is_tenant = false AND empresa_pai_id::text = public.app_usuario_empresa_id()::text)
  )
  WITH CHECK (
    public.app_is_master()
    OR id::text = public.app_usuario_empresa_id()::text
    OR (is_tenant = false AND empresa_pai_id::text = public.app_usuario_empresa_id()::text)
  );

CREATE INDEX IF NOT EXISTS empresas_pai_tenant_idx ON public.empresas (empresa_pai_id, is_tenant);

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Conferência (logado como usuário comum deve retornar 137 no app):
-- SELECT count(*) FROM public.parceiros;
