-- Discador interno do Interfone Virtual: morador/síndico logado descobre o endereço do interfone do seu condomínio.
-- Reaproveita o mesmo motor de chamadas (cond_interfone_chamar_v2). Idempotente.
BEGIN;
CREATE OR REPLACE FUNCTION public.cond_interfone_slug(p_condominio uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.slug FROM public.cond_interfone_config c
   WHERE c.condominio_id = p_condominio AND c.ativo = true
     AND (
       p_condominio IN (SELECT public.cond_empresas_visiveis())
       OR EXISTS (SELECT 1 FROM public.cond_unidades_vinculos v
                    JOIN public.cond_unidades u ON u.id = v.cond_unidade_id
                    LEFT JOIN public.usuarios us ON us.id = v.usuario_id
                   WHERE u.condominio_id = p_condominio
                     AND (v.usuario_id = auth.uid() OR lower(us.email) = lower(coalesce(auth.jwt()->>'email',''))))
     )
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.cond_interfone_slug(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.cond_interfone_slug(uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
