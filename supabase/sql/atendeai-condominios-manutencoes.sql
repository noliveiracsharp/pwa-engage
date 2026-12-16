-- AtendeAI · Condomínios · Manutenções & Patrimônio
-- Reaproveita as tabelas do módulo de Manutenções (manutencao_ativos / _planos / _os / _modelos).
-- Rode DEPOIS de atendeai-manutencoes.sql, -fase2 e -fase3.
BEGIN;

-- Bens patrimoniais = equipamentos do módulo de manutenção, marcados com o condomínio.
ALTER TABLE public.manutencao_ativos
  ADD COLUMN IF NOT EXISTS condominio_id uuid REFERENCES public.empresas(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS espaco_id uuid REFERENCES public.cond_espacos(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS identificacao text,
  ADD COLUMN IF NOT EXISTS quantidade numeric NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS status_patrimonio text NOT NULL DEFAULT 'ativo',
  ADD COLUMN IF NOT EXISTS nota_fiscal text,
  ADD COLUMN IF NOT EXISTS valor numeric(14,2),
  ADD COLUMN IF NOT EXISTS data_nota date;
ALTER TABLE public.manutencao_planos ADD COLUMN IF NOT EXISTS condominio_id uuid REFERENCES public.empresas(id) ON DELETE CASCADE;
ALTER TABLE public.manutencao_os     ADD COLUMN IF NOT EXISTS condominio_id uuid REFERENCES public.empresas(id) ON DELETE CASCADE;
ALTER TABLE public.manutencao_modelos ADD COLUMN IF NOT EXISTS condominio_id uuid REFERENCES public.empresas(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS manut_ativos_cond_idx ON public.manutencao_ativos(condominio_id);
CREATE INDEX IF NOT EXISTS manut_planos_cond_idx ON public.manutencao_planos(condominio_id, proxima_data);
CREATE INDEX IF NOT EXISTS manut_os_cond_idx ON public.manutencao_os(condominio_id, data_prevista);
CREATE INDEX IF NOT EXISTS manut_modelos_cond_idx ON public.manutencao_modelos(condominio_id);

-- Gestão do condomínio (administradora, síndico, gerente) acessa os registros do condomínio. Master acessa tudo.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['manutencao_ativos','manutencao_planos','manutencao_os','manutencao_modelos'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %1$s_cond ON public.%1$s', t);
    EXECUTE format('CREATE POLICY %1$s_cond ON public.%1$s FOR ALL TO authenticated
      USING (condominio_id IS NOT NULL AND (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis())))
      WITH CHECK (condominio_id IS NOT NULL AND (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis())))', t);
  END LOOP;
END $$;

-- Chamados abertos pelo QR Code do bem (/ativo/:token) herdam o condomínio do bem.
CREATE OR REPLACE FUNCTION public.manut_os_herdar_condominio() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.condominio_id IS NULL AND NEW.ativo_id IS NOT NULL THEN
    SELECT condominio_id INTO NEW.condominio_id FROM public.manutencao_ativos WHERE id = NEW.ativo_id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS manut_os_herdar_condominio ON public.manutencao_os;
CREATE TRIGGER manut_os_herdar_condominio BEFORE INSERT ON public.manutencao_os FOR EACH ROW EXECUTE FUNCTION public.manut_os_herdar_condominio();

INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Manutenções & Patrimônio', '/condominios/manutencoes', 'Wrench', false, 19, true, p.id
  FROM (SELECT id FROM public.funcoes WHERE path = '/condominios' AND funcoes_pai_id IS NULL LIMIT 1) p
 WHERE NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = '/condominios/manutencoes');
COMMIT;
NOTIFY pgrst, 'reload schema';
