-- ConectCon HUB — Equipe & Diretoria visível ao morador (somente leitura)
-- Rode no SQL Editor. Idempotente.
CREATE OR REPLACE FUNCTION public.cond_equipe_publica(p_condominio uuid)
RETURNS TABLE (id text, origem text, nome text, cargo text, funcao text, vinculo text,
               celular text, turno text, inicio date, fim date, status boolean,
               unidade_label text, empresa_nome text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Não autenticado'; END IF;
  IF NOT (public.app_is_master()
          OR p_condominio IN (SELECT public.cond_empresas_visiveis())
          OR EXISTS (SELECT 1 FROM public.cond_unidades_vinculos v
                       JOIN public.cond_unidades un ON un.id = v.cond_unidade_id
                       JOIN public.usuarios us ON us.id = v.usuario_id
                      WHERE un.condominio_id = p_condominio
                        AND (us.id = auth.uid() OR lower(us.email) = lower(auth.jwt() ->> 'email'))
                        AND COALESCE(to_jsonb(v)->>'status_conexao', 'ativo') = 'ativo'
                        AND NOT COALESCE((to_jsonb(v)->>'arquivado')::boolean, false)
                        AND (v.data_fim IS NULL OR v.data_fim >= CURRENT_DATE))) THEN
    RAISE EXCEPTION 'Sem acesso a este condomínio';
  END IF;

  RETURN QUERY
  SELECT e.id::text, 'equipe'::text, e.nome, e.cargo, NULL::text, e.vinculo,
         e.celular, e.turno, e.inicio, e.fim, e.status,
         (SELECT b.nome || ' — ' || un.numero FROM public.cond_unidades un
            LEFT JOIN public.cond_blocos b ON b.id = un.cond_bloco_id WHERE un.id = e.cond_unidade_id),
         (SELECT COALESCE(em.nome_fantasia, em.razao_social) FROM public.empresas em
           WHERE em.id = CASE e.vinculo
             WHEN 'administradora' THEN c.administradora_id
             WHEN 'facilities' THEN c.facilities_id
             ELSE e.empresa_id END)
    FROM public.cond_equipe e
    JOIN public.empresas c ON c.id = e.condominio_id
   WHERE e.condominio_id = p_condominio
  UNION ALL
  SELECT 'u-' || v.id::text, 'unidade'::text, u.nome, NULL::text, v.funcao_condominio, 'morador'::text,
         u.celular, NULL::text, NULL::date, NULL::date, COALESCE(to_jsonb(v)->>'status_conexao', '') <> 'bloqueado',
         b.nome || ' — ' || un.numero, NULL::text
    FROM public.cond_unidades_vinculos v
    JOIN public.cond_unidades un ON un.id = v.cond_unidade_id
    LEFT JOIN public.cond_blocos b ON b.id = un.cond_bloco_id
    JOIN public.usuarios u ON u.id = v.usuario_id
   WHERE un.condominio_id = p_condominio
     AND v.funcao_condominio IN ('sindico','subsindico','conselheiro_consultivo','conselheiro_fiscal')
     AND NOT COALESCE((to_jsonb(v)->>'arquivado')::boolean, false);
END $$;
REVOKE ALL ON FUNCTION public.cond_equipe_publica(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.cond_equipe_publica(uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
