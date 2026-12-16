-- White Label por condomínio: logo e cores já ficam no cadastro (empresas).
-- Esta função entrega a marca a quem tem vínculo ativo no condomínio (síndico, moradores).
CREATE OR REPLACE FUNCTION public.cond_marca(p_condominio uuid)
RETURNS TABLE (titulo text, nome text, logo text, logo_escuro text, cor_primaria_claro text, cor_primaria_escuro text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(NULLIF(to_jsonb(e)->>'titulo',''), to_jsonb(e)->>'nome'), to_jsonb(e)->>'nome',
         NULLIF(to_jsonb(e)->>'logo',''), NULLIF(to_jsonb(e)->>'logo_escuro',''),
         NULLIF(to_jsonb(e)->>'cor_primaria_claro',''), NULLIF(to_jsonb(e)->>'cor_primaria_escuro','')
  FROM public.empresas e
  WHERE e.id = p_condominio
    AND EXISTS (
      SELECT 1 FROM public.cond_unidades_vinculos v
      JOIN public.cond_unidades u ON u.id = v.cond_unidade_id
      JOIN public.usuarios us ON us.id = v.usuario_id
      WHERE u.condominio_id = p_condominio
        AND (us.id = auth.uid() OR lower(us.email) = lower(auth.jwt() ->> 'email'))
        AND COALESCE(to_jsonb(v)->>'status_conexao', 'ativo') = 'ativo'
        AND (v.data_fim IS NULL OR v.data_fim >= current_date)
    );
$$;
REVOKE ALL ON FUNCTION public.cond_marca(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.cond_marca(uuid) TO authenticated;
