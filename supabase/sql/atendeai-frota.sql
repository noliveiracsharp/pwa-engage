-- Atende.ai — Frota (Etapa 1): veículos e diário de bordo
-- Rode inteiro no SQL Editor do Supabase.

CREATE TABLE IF NOT EXISTS public.veiculos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid REFERENCES public.empresas(id) ON DELETE CASCADE,
  placa text NOT NULL,
  marca text,
  modelo text,
  ano integer,
  cor text,
  combustivel text DEFAULT 'flex',
  consumo_gasolina numeric(6,2),
  consumo_alcool numeric(6,2),
  km_atual integer DEFAULT 0,
  status text NOT NULL DEFAULT 'disponivel' CHECK (status IN ('disponivel','em_rota','em_manutencao','inativo')),
  observacao text,
  created_at timestamptz DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS veiculos_empresa_placa ON public.veiculos (empresa_id, upper(placa));

CREATE TABLE IF NOT EXISTS public.veiculos_diario (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid REFERENCES public.empresas(id) ON DELETE CASCADE,
  veiculo_id uuid NOT NULL REFERENCES public.veiculos(id) ON DELETE CASCADE,
  condutor_id uuid,
  condutor_nome text,
  finalidade text,
  saida_em timestamptz NOT NULL DEFAULT now(),
  km_inicial integer NOT NULL,
  foto_inicial text,
  chegada_em timestamptz,
  km_final integer,
  foto_final text,
  km_total integer GENERATED ALWAYS AS (CASE WHEN km_final IS NULL THEN NULL ELSE km_final - km_inicial END) STORED,
  status text NOT NULL DEFAULT 'em_andamento' CHECK (status IN ('em_andamento','concluido')),
  observacao text,
  created_at timestamptz DEFAULT now(),
  CONSTRAINT km_final_maior CHECK (km_final IS NULL OR km_final >= km_inicial)
);
CREATE INDEX IF NOT EXISTS veiculos_diario_veiculo ON public.veiculos_diario (veiculo_id, saida_em DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.veiculos, public.veiculos_diario TO authenticated;
GRANT ALL ON public.veiculos, public.veiculos_diario TO service_role;

ALTER TABLE public.veiculos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.veiculos_diario ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS veiculos_empresa ON public.veiculos;
CREATE POLICY veiculos_empresa ON public.veiculos FOR ALL TO authenticated
  USING (empresa_id IN (SELECT public.app_empresas_leitura()))
  WITH CHECK (empresa_id IN (SELECT public.app_empresas_leitura()));

DROP POLICY IF EXISTS veiculos_diario_empresa ON public.veiculos_diario;
CREATE POLICY veiculos_diario_empresa ON public.veiculos_diario FOR ALL TO authenticated
  USING (empresa_id IN (SELECT public.app_empresas_leitura()))
  WITH CHECK (empresa_id IN (SELECT public.app_empresas_leitura()));

-- Mantém o veículo sincronizado: saída => em rota; chegada => disponível + KM atual.
CREATE OR REPLACE FUNCTION public.veiculos_diario_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'em_andamento' THEN
    UPDATE veiculos SET status = 'em_rota', km_atual = GREATEST(COALESCE(km_atual,0), NEW.km_inicial) WHERE id = NEW.veiculo_id;
  ELSIF NEW.status = 'concluido' THEN
    UPDATE veiculos SET status = CASE WHEN status = 'em_rota' THEN 'disponivel' ELSE status END,
      km_atual = GREATEST(COALESCE(km_atual,0), COALESCE(NEW.km_final, NEW.km_inicial)) WHERE id = NEW.veiculo_id;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_veiculos_diario_sync ON public.veiculos_diario;
CREATE TRIGGER trg_veiculos_diario_sync AFTER INSERT OR UPDATE ON public.veiculos_diario
  FOR EACH ROW EXECUTE FUNCTION public.veiculos_diario_sync();

NOTIFY pgrst, 'reload schema';
