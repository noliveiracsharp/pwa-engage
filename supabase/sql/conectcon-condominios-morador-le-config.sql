-- Morador pode LER as regras do seu condomínio (cond_config). Escrita continua só para a gestão.
BEGIN;
DROP POLICY IF EXISTS cond_config_morador_le ON public.cond_config;
CREATE POLICY cond_config_morador_le ON public.cond_config FOR SELECT TO authenticated
  USING (condominio_id IN (
    SELECT u.condominio_id FROM public.cond_unidades_vinculos v
      JOIN public.cond_unidades u ON u.id = v.cond_unidade_id
      LEFT JOIN public.usuarios us ON us.id = v.usuario_id
     WHERE v.usuario_id = auth.uid() OR lower(us.email) = lower(coalesce(auth.jwt()->>'email',''))));
NOTIFY pgrst, 'reload schema';
COMMIT;
