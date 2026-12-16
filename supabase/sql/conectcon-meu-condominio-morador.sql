-- ConectCon HUB · Meu Condomínio para morador: lê o condomínio, administradora e facilities do próprio vínculo.
-- Idempotente. Rode inteiro no SQL Editor.
CREATE OR REPLACE FUNCTION public.cond_meu_condominio(p_condominio uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.empresas; r jsonb;
BEGIN
  IF NOT (public.app_is_master()
    OR p_condominio IN (SELECT public.cond_empresas_visiveis())
    OR EXISTS (SELECT 1 FROM public.cond_unidades_vinculos v
                 JOIN public.cond_unidades un ON un.id = v.cond_unidade_id
                 JOIN public.usuarios us ON us.id = v.usuario_id
                WHERE un.condominio_id = p_condominio
                  AND (us.id = auth.uid() OR lower(us.email) = lower(auth.jwt() ->> 'email'))
                  AND NOT COALESCE((to_jsonb(v)->>'arquivado')::boolean, false)
                  AND (v.data_fim IS NULL OR v.data_fim >= CURRENT_DATE))) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO c FROM public.empresas WHERE id = p_condominio;
  IF NOT FOUND THEN RETURN NULL; END IF;
  r := jsonb_build_object('condominio', to_jsonb(c));
  r := r || jsonb_build_object('administradora', (SELECT to_jsonb(e) FROM public.empresas e WHERE e.id = (to_jsonb(c)->>'administradora_id')::uuid));
  r := r || jsonb_build_object('facilities', (SELECT to_jsonb(e) FROM public.empresas e WHERE e.id = (to_jsonb(c)->>'facilities_id')::uuid));
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.cond_meu_condominio(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cond_meu_condominio(uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
