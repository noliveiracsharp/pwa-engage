-- Acessos do usuário logado nas unidades, agora com a função no condomínio (ex.: Síndico).
DROP FUNCTION IF EXISTS public.cond_meus_acessos();
CREATE FUNCTION public.cond_meus_acessos()
RETURNS TABLE (vinculo_id uuid, unidade_id uuid, condominio_id uuid, condominio_nome text, bloco text, numero text, papel text, funcao text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT v.id, u.id, u.condominio_id,
         COALESCE(NULLIF(to_jsonb(e)->>'titulo', ''), NULLIF(to_jsonb(e)->>'nome', ''),
                  NULLIF(to_jsonb(e)->>'nome_fantasia', ''), NULLIF(to_jsonb(e)->>'razao_social', ''), 'Condomínio')::text,
         b.nome::text, u.numero::text, v.papel::text,
         NULLIF(to_jsonb(v)->>'funcao_condominio', '')::text
  FROM public.cond_unidades_vinculos v
  JOIN public.cond_unidades u ON u.id = v.cond_unidade_id
  LEFT JOIN public.cond_blocos b ON b.id = u.cond_bloco_id
  JOIN public.empresas e ON e.id = u.condominio_id
  JOIN public.usuarios us ON us.id = v.usuario_id
  WHERE (us.id = auth.uid() OR lower(us.email) = lower(auth.jwt() ->> 'email'))
    AND COALESCE(to_jsonb(v)->>'status_conexao', 'ativo') = 'ativo'
    AND (v.data_fim IS NULL OR v.data_fim >= current_date);
$$;
REVOKE ALL ON FUNCTION public.cond_meus_acessos() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.cond_meus_acessos() TO authenticated;
