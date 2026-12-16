-- ============================================================================
-- Atende.ai — Vertical Condomínios: Fundação Cadastral
-- Condomínio (empresas + classificação) -> Blocos -> Unidades -> Vínculos (usuários)
-- Vagas (posse / sorteio), catálogos de veículos e veículos da unidade.
-- Seguro para rodar mais de uma vez. Rode no SQL Editor.
-- ============================================================================
BEGIN;

-- Helper: condomínios que o usuário logado pode administrar (própria empresa ou filhos dela)
CREATE OR REPLACE FUNCTION public.cond_empresas_visiveis()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM public.empresas
   WHERE id = public.app_usuario_empresa_id()
      OR empresa_pai_id = public.app_usuario_empresa_id()
$$;
GRANT EXECUTE ON FUNCTION public.cond_empresas_visiveis() TO authenticated;

-- 1. BLOCOS / TORRES
CREATE TABLE IF NOT EXISTS public.cond_blocos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nome text NOT NULL,
  quantidade_andares integer NOT NULL DEFAULT 1,
  ordem integer NOT NULL DEFAULT 0,
  observacoes text,
  status boolean NOT NULL DEFAULT true,
  alterado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cond_blocos_nome_unique UNIQUE (condominio_id, nome)
);
CREATE INDEX IF NOT EXISTS cond_blocos_condominio_idx ON public.cond_blocos(condominio_id);

-- 2. UNIDADES
CREATE TABLE IF NOT EXISTS public.cond_unidades (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  cond_bloco_id uuid NOT NULL REFERENCES public.cond_blocos(id) ON DELETE CASCADE,
  numero text NOT NULL,
  tipo text NOT NULL DEFAULT 'apartamento'
    CHECK (tipo IN ('apartamento','casa','sala','loja','cobertura','vaga_autonoma','outro')),
  andar integer,
  fracao_ideal numeric(12,8) NOT NULL DEFAULT 0,
  area_privativa numeric(10,2),
  observacoes text,
  status boolean NOT NULL DEFAULT true,
  alterado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cond_unidades_numero_unique UNIQUE (cond_bloco_id, numero)
);
CREATE INDEX IF NOT EXISTS cond_unidades_condominio_idx ON public.cond_unidades(condominio_id);
CREATE INDEX IF NOT EXISTS cond_unidades_bloco_idx ON public.cond_unidades(cond_bloco_id);

-- Condomínio da unidade sempre igual ao do bloco
CREATE OR REPLACE FUNCTION public.cond_unidades_set_condominio() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  SELECT condominio_id INTO NEW.condominio_id FROM public.cond_blocos WHERE id = NEW.cond_bloco_id;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_cond_unidades_condominio ON public.cond_unidades;
CREATE TRIGGER trg_cond_unidades_condominio BEFORE INSERT OR UPDATE ON public.cond_unidades
FOR EACH ROW EXECUTE FUNCTION public.cond_unidades_set_condominio();

-- 3. VAGAS (posse e futuro sorteio)
CREATE TABLE IF NOT EXISTS public.cond_vagas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  cond_bloco_id uuid REFERENCES public.cond_blocos(id) ON DELETE SET NULL,
  cond_unidade_id uuid REFERENCES public.cond_unidades(id) ON DELETE SET NULL,
  identificacao text NOT NULL,
  piso_setor text,
  tipo_veiculo text NOT NULL DEFAULT 'carro'
    CHECK (tipo_veiculo IN ('carro','moto','utilitario','bicicleta')),
  is_pcd boolean NOT NULL DEFAULT false,
  is_idoso boolean NOT NULL DEFAULT false,
  is_coberta boolean NOT NULL DEFAULT true,
  is_gaveta boolean NOT NULL DEFAULT false,
  vaga_bloqueadora_id uuid REFERENCES public.cond_vagas(id) ON DELETE SET NULL,
  modalidade_posse text NOT NULL DEFAULT 'sorteada'
    CHECK (modalidade_posse IN ('escriturada','sorteada','rotativa','visitante')),
  participa_sorteio boolean NOT NULL DEFAULT true,
  data_inicio_vigencia date,
  data_fim_vigencia date,
  observacoes text,
  status boolean NOT NULL DEFAULT true,
  alterado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cond_vagas_identificacao_unique UNIQUE (condominio_id, identificacao),
  CONSTRAINT cond_vagas_nao_bloqueia_a_si CHECK (vaga_bloqueadora_id IS NULL OR vaga_bloqueadora_id <> id)
);
CREATE INDEX IF NOT EXISTS cond_vagas_condominio_idx ON public.cond_vagas(condominio_id);
CREATE INDEX IF NOT EXISTS cond_vagas_unidade_idx ON public.cond_vagas(cond_unidade_id);

-- 4. VÍNCULOS USUÁRIO x UNIDADE (login próprio; regras de convenção)
CREATE TABLE IF NOT EXISTS public.cond_unidades_vinculos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cond_unidade_id uuid NOT NULL REFERENCES public.cond_unidades(id) ON DELETE CASCADE,
  usuario_id uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE CASCADE,
  papel text NOT NULL DEFAULT 'proprietario'
    CHECK (papel IN ('proprietario','inquilino','familiar','preposto')),
  is_residente boolean NOT NULL DEFAULT true,
  is_responsavel_financeiro boolean NOT NULL DEFAULT false,
  percentual_responsabilidade numeric(5,2) NOT NULL DEFAULT 100
    CHECK (percentual_responsabilidade >= 0 AND percentual_responsabilidade <= 100),
  pode_reservar_espacos boolean NOT NULL DEFAULT true,
  pode_cadastrar_visitantes boolean NOT NULL DEFAULT true,
  pode_cadastrar_veiculos boolean NOT NULL DEFAULT true,
  pode_votar_assembleia boolean NOT NULL DEFAULT true,
  data_inicio date NOT NULL DEFAULT CURRENT_DATE,
  data_fim date,
  observacoes text,
  status boolean NOT NULL DEFAULT true,
  alterado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cond_vinculo_unique UNIQUE (cond_unidade_id, usuario_id, papel)
);
CREATE INDEX IF NOT EXISTS cond_vinculos_unidade_idx ON public.cond_unidades_vinculos(cond_unidade_id);
CREATE INDEX IF NOT EXISTS cond_vinculos_usuario_idx ON public.cond_unidades_vinculos(usuario_id);

-- Proprietário não residente: sem uso de áreas comuns, visitantes e veículos (convenção)
CREATE OR REPLACE FUNCTION public.cond_vinculos_regras() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.papel = 'proprietario' AND NEW.is_residente = false THEN
    NEW.pode_reservar_espacos := false;
    NEW.pode_cadastrar_visitantes := false;
    NEW.pode_cadastrar_veiculos := false;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.papel = 'inquilino' THEN
    NEW.pode_votar_assembleia := false; -- só com procuração; libere manualmente
  END IF;
  IF NEW.data_fim IS NOT NULL AND NEW.data_fim < CURRENT_DATE THEN
    NEW.status := false;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_cond_vinculos_regras ON public.cond_unidades_vinculos;
CREATE TRIGGER trg_cond_vinculos_regras BEFORE INSERT OR UPDATE ON public.cond_unidades_vinculos
FOR EACH ROW EXECUTE FUNCTION public.cond_vinculos_regras();

-- 5. CATÁLOGOS DE VEÍCULOS (globais; só Master altera)
CREATE TABLE IF NOT EXISTS public.veiculos_marcas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  descricao text NOT NULL UNIQUE,
  tipo text NOT NULL DEFAULT 'carro' CHECK (tipo IN ('carro','moto','utilitario','outro')),
  status boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.veiculos_modelos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  marca_id uuid NOT NULL REFERENCES public.veiculos_marcas(id) ON DELETE CASCADE,
  descricao text NOT NULL,
  status boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT veiculos_modelos_unique UNIQUE (marca_id, descricao)
);
CREATE INDEX IF NOT EXISTS veiculos_modelos_marca_idx ON public.veiculos_modelos(marca_id);
CREATE TABLE IF NOT EXISTS public.veiculos_cores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  descricao text NOT NULL UNIQUE,
  hex_padrao text,
  status boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 6. VEÍCULOS DA UNIDADE
CREATE TABLE IF NOT EXISTS public.cond_unidades_veiculos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cond_unidade_id uuid NOT NULL REFERENCES public.cond_unidades(id) ON DELETE CASCADE,
  cond_vaga_id uuid REFERENCES public.cond_vagas(id) ON DELETE SET NULL,
  placa text NOT NULL,
  marca_id uuid REFERENCES public.veiculos_marcas(id) ON DELETE RESTRICT,
  modelo_id uuid REFERENCES public.veiculos_modelos(id) ON DELETE RESTRICT,
  cor_id uuid REFERENCES public.veiculos_cores(id) ON DELETE RESTRICT,
  tipo text NOT NULL DEFAULT 'carro' CHECK (tipo IN ('carro','moto','van','utilitario','bicicleta')),
  observacoes text,
  status boolean NOT NULL DEFAULT true,
  alterado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cond_veiculos_unidade_idx ON public.cond_unidades_veiculos(cond_unidade_id);
CREATE INDEX IF NOT EXISTS cond_veiculos_vaga_idx ON public.cond_unidades_veiculos(cond_vaga_id);
CREATE INDEX IF NOT EXISTS cond_veiculos_placa_idx ON public.cond_unidades_veiculos(upper(placa));

-- Placa sempre maiúscula e sem traço
CREATE OR REPLACE FUNCTION public.cond_veiculos_normaliza() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.placa := upper(regexp_replace(NEW.placa, '[^A-Za-z0-9]', '', 'g'));
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_cond_veiculos_normaliza ON public.cond_unidades_veiculos;
CREATE TRIGGER trg_cond_veiculos_normaliza BEFORE INSERT OR UPDATE ON public.cond_unidades_veiculos
FOR EACH ROW EXECUTE FUNCTION public.cond_veiculos_normaliza();

-- 7. GRANTS
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.cond_blocos, public.cond_unidades, public.cond_vagas, public.cond_unidades_vinculos,
  public.veiculos_marcas, public.veiculos_modelos, public.veiculos_cores, public.cond_unidades_veiculos
TO authenticated;
GRANT ALL ON
  public.cond_blocos, public.cond_unidades, public.cond_vagas, public.cond_unidades_vinculos,
  public.veiculos_marcas, public.veiculos_modelos, public.veiculos_cores, public.cond_unidades_veiculos
TO service_role;

-- 8. RLS
ALTER TABLE public.cond_blocos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cond_unidades ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cond_vagas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cond_unidades_vinculos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.veiculos_marcas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.veiculos_modelos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.veiculos_cores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cond_unidades_veiculos ENABLE ROW LEVEL SECURITY;

-- Unidades do usuário logado (morador / proprietário)
CREATE OR REPLACE FUNCTION public.cond_minhas_unidades()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT cond_unidade_id FROM public.cond_unidades_vinculos
   WHERE usuario_id = auth.uid() AND status = true
$$;
GRANT EXECUTE ON FUNCTION public.cond_minhas_unidades() TO authenticated;

-- Blocos: gestão da empresa; morador lê o bloco da sua unidade
DROP POLICY IF EXISTS cond_blocos_gestao ON public.cond_blocos;
CREATE POLICY cond_blocos_gestao ON public.cond_blocos FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));
DROP POLICY IF EXISTS cond_blocos_morador ON public.cond_blocos;
CREATE POLICY cond_blocos_morador ON public.cond_blocos FOR SELECT TO authenticated
  USING (id IN (SELECT cond_bloco_id FROM public.cond_unidades WHERE id IN (SELECT public.cond_minhas_unidades())));

-- Unidades
DROP POLICY IF EXISTS cond_unidades_gestao ON public.cond_unidades;
CREATE POLICY cond_unidades_gestao ON public.cond_unidades FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));
DROP POLICY IF EXISTS cond_unidades_morador ON public.cond_unidades;
CREATE POLICY cond_unidades_morador ON public.cond_unidades FOR SELECT TO authenticated
  USING (id IN (SELECT public.cond_minhas_unidades()));

-- Vagas
DROP POLICY IF EXISTS cond_vagas_gestao ON public.cond_vagas;
CREATE POLICY cond_vagas_gestao ON public.cond_vagas FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));
DROP POLICY IF EXISTS cond_vagas_morador ON public.cond_vagas;
CREATE POLICY cond_vagas_morador ON public.cond_vagas FOR SELECT TO authenticated
  USING (cond_unidade_id IN (SELECT public.cond_minhas_unidades()));

-- Vínculos: gestão total; usuário só lê os próprios (não altera as próprias permissões)
DROP POLICY IF EXISTS cond_vinculos_gestao ON public.cond_unidades_vinculos;
CREATE POLICY cond_vinculos_gestao ON public.cond_unidades_vinculos FOR ALL TO authenticated
  USING (public.app_is_master() OR cond_unidade_id IN (SELECT id FROM public.cond_unidades WHERE condominio_id IN (SELECT public.cond_empresas_visiveis())))
  WITH CHECK (public.app_is_master() OR cond_unidade_id IN (SELECT id FROM public.cond_unidades WHERE condominio_id IN (SELECT public.cond_empresas_visiveis())));
DROP POLICY IF EXISTS cond_vinculos_proprio ON public.cond_unidades_vinculos;
CREATE POLICY cond_vinculos_proprio ON public.cond_unidades_vinculos FOR SELECT TO authenticated
  USING (usuario_id = auth.uid());

-- Veículos: gestão total; morador com pode_cadastrar_veiculos gerencia os da sua unidade
DROP POLICY IF EXISTS cond_veiculos_gestao ON public.cond_unidades_veiculos;
CREATE POLICY cond_veiculos_gestao ON public.cond_unidades_veiculos FOR ALL TO authenticated
  USING (public.app_is_master() OR cond_unidade_id IN (SELECT id FROM public.cond_unidades WHERE condominio_id IN (SELECT public.cond_empresas_visiveis())))
  WITH CHECK (public.app_is_master() OR cond_unidade_id IN (SELECT id FROM public.cond_unidades WHERE condominio_id IN (SELECT public.cond_empresas_visiveis())));
DROP POLICY IF EXISTS cond_veiculos_morador_ler ON public.cond_unidades_veiculos;
CREATE POLICY cond_veiculos_morador_ler ON public.cond_unidades_veiculos FOR SELECT TO authenticated
  USING (cond_unidade_id IN (SELECT public.cond_minhas_unidades()));
DROP POLICY IF EXISTS cond_veiculos_morador_gravar ON public.cond_unidades_veiculos;
CREATE POLICY cond_veiculos_morador_gravar ON public.cond_unidades_veiculos FOR ALL TO authenticated
  USING (cond_unidade_id IN (SELECT cond_unidade_id FROM public.cond_unidades_vinculos
          WHERE usuario_id = auth.uid() AND status AND pode_cadastrar_veiculos))
  WITH CHECK (cond_unidade_id IN (SELECT cond_unidade_id FROM public.cond_unidades_vinculos
          WHERE usuario_id = auth.uid() AND status AND pode_cadastrar_veiculos));

-- Catálogos: todos leem, só Master grava
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['veiculos_marcas','veiculos_modelos','veiculos_cores'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t||'_ler', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (true)', t||'_ler', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t||'_master', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.app_is_master()) WITH CHECK (public.app_is_master())', t||'_master', t);
  END LOOP;
END $$;

-- 9. MENU: tela Condomínios (liberada ao perfil Master; ajuste os demais em Perfis)
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status)
SELECT 'Condomínios', '/condominios', 'building-2', true, 60, true
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/condominios');

INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
SELECT p.id, f.id, true, true, true, true
FROM public.perfil p JOIN public.funcoes f ON f.path = '/condominios'
WHERE p.ordem = 0
  AND NOT EXISTS (SELECT 1 FROM public.menu m WHERE m.perfil_id = p.id AND m.funcoes_id = f.id);

-- 10. CARGA INICIAL — MARCAS
INSERT INTO public.veiculos_marcas (descricao, tipo) VALUES
  ('Audi','carro'),('BMW','carro'),('BYD','carro'),('Caoa Chery','carro'),('Chevrolet','carro'),
  ('Citroën','carro'),('Fiat','carro'),('Ford','carro'),('GWM','carro'),('Honda','carro'),
  ('Hyundai','carro'),('Jeep','carro'),('Mercedes-Benz','carro'),('Mitsubishi','carro'),
  ('Nissan','carro'),('Peugeot','carro'),('Renault','carro'),('Toyota','carro'),
  ('Volkswagen','carro'),('Volvo','carro'),
  ('BMW Motorrad','moto'),('Honda Motos','moto'),('Yamaha','moto')
ON CONFLICT (descricao) DO NOTHING;

-- 11. CARGA INICIAL — CORES
INSERT INTO public.veiculos_cores (descricao, hex_padrao) VALUES
  ('Amarelo','#ECC94B'),('Azul','#3182CE'),('Bege','#D6C7A1'),('Branco','#FFFFFF'),
  ('Cinza','#808080'),('Laranja','#DD6B20'),('Marrom','#7B341E'),('Prata','#C0C0C0'),
  ('Preto','#000000'),('Verde','#38A169'),('Vermelho','#E53E3E'),('Vinho','#722F37')
ON CONFLICT (descricao) DO NOTHING;

-- 12. CARGA INICIAL — MODELOS
INSERT INTO public.veiculos_modelos (marca_id, descricao)
SELECT m.id, x.modelo
FROM (VALUES
  ('Chevrolet','Cruze'),('Chevrolet','Onix'),('Chevrolet','Onix Plus'),('Chevrolet','S10'),('Chevrolet','Spin'),('Chevrolet','Tracker'),
  ('Fiat','Argo'),('Fiat','Fastback'),('Fiat','Fiorino'),('Fiat','Mobi'),('Fiat','Pulse'),('Fiat','Strada'),('Fiat','Toro'),
  ('Honda','City'),('Honda','Civic'),('Honda','CR-V'),('Honda','Fit'),('Honda','HR-V'),
  ('Hyundai','Creta'),('Hyundai','HB20'),('Hyundai','HB20S'),
  ('Jeep','Commander'),('Jeep','Compass'),('Jeep','Renegade'),
  ('Toyota','Corolla'),('Toyota','Corolla Cross'),('Toyota','Hilux'),('Toyota','SW4'),('Toyota','Yaris'),
  ('Volkswagen','Gol'),('Volkswagen','Nivus'),('Volkswagen','Polo'),('Volkswagen','Saveiro'),('Volkswagen','T-Cross'),('Volkswagen','Taos'),('Volkswagen','Virtus'),
  ('Honda Motos','Biz 125'),('Honda Motos','CG 160 Fan'),('Honda Motos','CG 160 Titan'),('Honda Motos','NXR 160 Bros'),('Honda Motos','PCX'),
  ('Yamaha','Crosser 150'),('Yamaha','Factor 150'),('Yamaha','Fazer FZ25'),('Yamaha','Lander 250'),('Yamaha','NMAX')
) AS x(marca, modelo)
JOIN public.veiculos_marcas m ON m.descricao = x.marca
ON CONFLICT (marca_id, descricao) DO NOTHING;

COMMIT;
NOTIFY pgrst, 'reload schema';

-- Conferência
SELECT 'veiculos_marcas' tabela, count(*) FROM public.veiculos_marcas
UNION ALL SELECT 'veiculos_modelos', count(*) FROM public.veiculos_modelos
UNION ALL SELECT 'veiculos_cores', count(*) FROM public.veiculos_cores;
