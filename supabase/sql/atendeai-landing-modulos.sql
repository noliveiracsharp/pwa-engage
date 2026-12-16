-- Permite que visitantes do site vejam os módulos adicionais
GRANT SELECT ON public.modulos_adicionais TO anon;
DROP POLICY IF EXISTS "Site público lê módulos" ON public.modulos_adicionais;
CREATE POLICY "Site público lê módulos" ON public.modulos_adicionais
  FOR SELECT TO anon USING (true);
