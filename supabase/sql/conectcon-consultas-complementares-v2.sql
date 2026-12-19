-- Execute após conectcon-consultas-sem-asterisco.sql. Não modifica dados nem amplia grants de tabelas.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.sistema_versoes') IS NOT NULL AND to_regprocedure('public.fn_sistema_versao_atual()') IS NULL THEN
 EXECUTE $ddl$CREATE FUNCTION public.fn_sistema_versao_atual() RETURNS text
 LANGUAGE sql STABLE SECURITY INVOKER AS $body$
 SELECT v.versao FROM public.sistema_versoes v WHERE v.is_atual=true AND auth.uid() IS NOT NULL
 ORDER BY v.major DESC,v.minor DESC,v.patch DESC LIMIT 1 $body$ $ddl$;
 REVOKE ALL ON FUNCTION public.fn_sistema_versao_atual() FROM PUBLIC,anon;
 GRANT EXECUTE ON FUNCTION public.fn_sistema_versao_atual() TO authenticated;
 END IF;
END $$;
-- Informações institucionais da empresa do projeto: somente após validar o mesmo token público.
CREATE OR REPLACE FUNCTION public.compartilhado_empresa(p_token text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT jsonb_build_object('nome',to_jsonb(e)->>'nome','titulo',to_jsonb(e)->>'titulo',
 'nome_fantasia',to_jsonb(e)->>'nome_fantasia','razao_social',to_jsonb(e)->>'razao_social',
 'logo',to_jsonb(e)->>'logo','logo_url',to_jsonb(e)->>'logo_url','cnpj_cpf',to_jsonb(e)->>'cnpj_cpf')
 FROM public.projetos p JOIN public.empresas e ON e.id=p.empresa_id
 WHERE coalesce(p_token,'')<>'' AND p.token_compartilhamento::text=p_token LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.compartilhado_empresa(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.compartilhado_empresa(text) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
