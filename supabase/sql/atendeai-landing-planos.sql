-- Permite que visitantes (sem login) vejam os planos ativos na página inicial.
GRANT SELECT ON public.planos_base TO anon;
DROP POLICY IF EXISTS "anon_le_planos_ativos" ON public.planos_base;
CREATE POLICY "anon_le_planos_ativos" ON public.planos_base
  FOR SELECT TO anon USING (status = true);
NOTIFY pgrst, 'reload schema';
