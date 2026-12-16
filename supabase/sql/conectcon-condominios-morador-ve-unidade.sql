-- ConectCon HUB — Morador pode LER a ficha completa da própria unidade
-- (alterar/incluir/excluir continua só para a gestão). Idempotente.
DROP FUNCTION IF EXISTS public.cond_unidade_pessoas(uuid);
CREATE FUNCTION public.cond_unidade_pessoas(p_unidade uuid)
RETURNS TABLE (usuario_id uuid, nome text, email text, celular text, cpf text, foto_url text, tem_acesso boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth AS $$
  SELECT u.id, u.nome, u.email, u.celular, u.cpf, u.foto_url, EXISTS (SELECT 1 FROM auth.users a WHERE a.id = u.id)
    FROM public.usuarios u
   WHERE (
           public.cond_pode_gerir_unidade(p_unidade)
           OR EXISTS (
             SELECT 1 FROM public.cond_unidades_vinculos mv
               LEFT JOIN public.usuarios me ON me.id = mv.usuario_id
              WHERE mv.cond_unidade_id = p_unidade
                AND (mv.usuario_id = auth.uid()
                     OR lower(me.email) = lower(coalesce(auth.jwt()->>'email','')))
           )
         )
     AND u.id IN (SELECT v.usuario_id FROM public.cond_unidades_vinculos v WHERE v.cond_unidade_id = p_unidade)
$$;
REVOKE ALL ON FUNCTION public.cond_unidade_pessoas(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.cond_unidade_pessoas(uuid) TO authenticated;
