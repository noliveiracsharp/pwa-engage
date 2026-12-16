-- ConectCon HUB · Atendimentos: morador puro nunca enxerga chamados de outra unidade.
-- Usuário com perfil "Morador" deixa de ser tratado como gestão, mesmo pertencendo à empresa do condomínio.
-- Idempotente. Rode inteiro no SQL Editor.
CREATE OR REPLACE FUNCTION public.cond_atend_eh_gestor(p_cond uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.app_is_master() OR (
    p_cond IN (SELECT public.cond_empresas_visiveis())
    AND NOT EXISTS (
      SELECT 1 FROM public.usuarios u JOIN public.perfil p ON p.id = u.perfil_id
       WHERE u.id = auth.uid() AND lower(p.descricao) = 'morador'
    )
  )
$$;
NOTIFY pgrst, 'reload schema';
