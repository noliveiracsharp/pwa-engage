-- =====================================================================
-- Unificação: PARCEIROS -> EMPRESAS
-- Empresa principal (ConectCon): 04b99b3f-d612-499e-992f-572efcf30017
--
-- O que este script faz (tudo em uma transação; se algo falhar, nada muda):
--  1) Faz um backup completo de parceiros (parceiros_backup_unificacao).
--  2) Acrescenta em empresas os campos de cliente/fornecedor.
--  3) Marca as empresas atuais como "operadoras" (is_tenant = true).
--  4) Copia todos os parceiros para empresas com O MESMO id e
--     empresa_pai_id = ConectCon (nada perde o vínculo).
--  5) Aponta todas as ligações (ofertas, financeiro, projetos, laudos,
--     cotações, compras, manutenção, pessoas...) para empresas.
--  6) Troca a tabela parceiros por uma visão de compatibilidade que lê e
--     grava em empresas — as telas continuam funcionando sem mudança.
-- Rode no SQL Editor do Supabase.
-- =====================================================================
BEGIN;

-- 0) Backup integral
DROP TABLE IF EXISTS public.parceiros_backup_unificacao;
CREATE TABLE public.parceiros_backup_unificacao AS TABLE public.parceiros;
REVOKE ALL ON public.parceiros_backup_unificacao FROM anon, authenticated;
GRANT ALL ON public.parceiros_backup_unificacao TO service_role;
ALTER TABLE public.parceiros_backup_unificacao ENABLE ROW LEVEL SECURITY;

-- 1) Novos campos em empresas
ALTER TABLE public.empresas
  ADD COLUMN IF NOT EXISTS is_tenant boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_cliente boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_fornecedor boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS empresa_origem_id uuid,
  ADD COLUMN IF NOT EXISTS parceiro_pai_id uuid REFERENCES public.empresas(id),
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS cep text,
  ADD COLUMN IF NOT EXISTS numero text,
  ADD COLUMN IF NOT EXISTS complemento text,
  ADD COLUMN IF NOT EXISTS bairro text,
  ADD COLUMN IF NOT EXISTS cidade text,
  ADD COLUMN IF NOT EXISTS uf text,
  ADD COLUMN IF NOT EXISTS observacoes text,
  ADD COLUMN IF NOT EXISTS cnae_principal_codigo text,
  ADD COLUMN IF NOT EXISTS cnae_principal_descricao text,
  ADD COLUMN IF NOT EXISTS cnaes_secundarios jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS porte text,
  ADD COLUMN IF NOT EXISTS opcao_pelo_simples boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS opcao_pelo_mei boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS natureza_juridica text,
  ADD COLUMN IF NOT EXISTS capital_social numeric,
  ADD COLUMN IF NOT EXISTS qsa jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS data_inicio_atividade date,
  ADD COLUMN IF NOT EXISTS situacao_cadastral text,
  ADD COLUMN IF NOT EXISTS motivo_situacao_cadastral text,
  ADD COLUMN IF NOT EXISTS dt_criacao timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS tipo_hierarquia text NOT NULL DEFAULT 'independente',
  ADD COLUMN IF NOT EXISTS cobranca_canais text,
  ADD COLUMN IF NOT EXISTS oferta_canais text,
  ADD COLUMN IF NOT EXISTS classificacao_id uuid REFERENCES public.parceiros_classifica(id);

ALTER TABLE public.empresas DROP CONSTRAINT IF EXISTS empresas_tipo_hierarquia_check;
ALTER TABLE public.empresas ADD CONSTRAINT empresas_tipo_hierarquia_check
  CHECK (tipo_hierarquia IN ('independente','matriz','filial','cliente'));
ALTER TABLE public.empresas DROP CONSTRAINT IF EXISTS empresas_cobranca_canais_check;
ALTER TABLE public.empresas ADD CONSTRAINT empresas_cobranca_canais_check
  CHECK (cobranca_canais IS NULL OR cobranca_canais IN ('whatsapp','email','ambos','nenhum'));
ALTER TABLE public.empresas DROP CONSTRAINT IF EXISTS empresas_oferta_canais_check;
ALTER TABLE public.empresas ADD CONSTRAINT empresas_oferta_canais_check
  CHECK (oferta_canais IS NULL OR oferta_canais IN ('whatsapp','email','ambos','nenhum'));

-- 2) Empresas atuais = operadoras do sistema
UPDATE public.empresas SET is_tenant = true;

-- 3) Automatismos de "empresa nova" só valem para operadoras
--    (evita criar categorias/contatos de empresa para cada cliente migrado)
CREATE OR REPLACE FUNCTION public.trg_empresa_semear_categorias()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.is_tenant THEN PERFORM public.itens_categorias_semear(NEW.id); END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.tg_empresa_contatos_iniciais() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT NEW.is_tenant THEN RETURN NULL; END IF;
  INSERT INTO cadastro_contatos (empresa_id, entidade, entidade_id, tipo, valor, principal)
  SELECT NEW.id, 'empresa', NEW.id, 'telefone', v, p FROM (VALUES
    (NULLIF(trim(NEW.telefone1),''), true),
    (NULLIF(trim(NEW.telefone2),''), false)) x(v, p)
  WHERE v IS NOT NULL AND char_length(v) >= 3
  ON CONFLICT (entidade, entidade_id, tipo, valor) DO NOTHING;
  RETURN NULL;
END $$;

-- 4) Copia parceiros -> empresas (mesmo id)
INSERT INTO public.empresas (
  id, empresa_pai_id, empresa_origem_id, is_tenant, is_cliente, is_fornecedor,
  nome, titulo, cnpj_cpf, tipo_pessoa, inscricao_estadual, email, telefone1, telefone2,
  cep, endereco, numero, complemento, bairro, cidade, uf, observacoes,
  cnae_principal_codigo, cnae_principal_descricao, cnaes_secundarios, porte,
  opcao_pelo_simples, opcao_pelo_mei, natureza_juridica, capital_social, qsa,
  data_inicio_atividade, situacao_cadastral, motivo_situacao_cadastral, status,
  dt_criacao, created_at, updated_at, criado_por, alterado_por, tipo_hierarquia,
  cobranca_canais, oferta_canais, classificacao_id, latitude, longitude
)
SELECT
  p.id, '04b99b3f-d612-499e-992f-572efcf30017'::uuid, p.empresa_id, false,
  COALESCE(p.is_cliente, false), COALESCE(p.is_fornecedor, false),
  p.razao_social, p.nome_fantasia, p.documento, COALESCE(p.tipo_pessoa, 'Jurídica'),
  p.inscricao_estadual, p.email, p.telefone, p.telefone2,
  p.cep, p.endereco, p.numero, p.complemento, p.bairro, p.cidade, p.uf, p.observacoes,
  p.cnae_principal_codigo, p.cnae_principal_descricao, COALESCE(p.cnaes_secundarios, '[]'::jsonb), p.porte,
  COALESCE(p.opcao_pelo_simples, false), COALESCE(p.opcao_pelo_mei, false), p.natureza_juridica,
  p.capital_social, COALESCE(p.qsa, '[]'::jsonb),
  p.data_inicio_atividade, p.situacao_cadastral, p.motivo_situacao_cadastral, COALESCE(p.status, true),
  p.dt_criacao, p.created_at, p.updated_at, p.criado_por, p.alterado_por, p.tipo_hierarquia,
  p.cobranca_canais, p.oferta_canais, p.classificacao_id, p.latitude, p.longitude
FROM public.parceiros p
ON CONFLICT (id) DO NOTHING;

-- Matriz/filial entre parceiros (mesmos ids)
UPDATE public.empresas e SET parceiro_pai_id = p.parceiro_pai_id
FROM public.parceiros p WHERE p.id = e.id AND p.parceiro_pai_id IS NOT NULL;

-- 5) Redireciona TODAS as chaves estrangeiras que apontavam para parceiros
DO $$
DECLARE r record; cols text;
BEGIN
  FOR r IN
    SELECT c.conname, c.conrelid::regclass AS tabela, c.conkey
    FROM pg_constraint c
    WHERE c.contype = 'f' AND c.confrelid = 'public.parceiros'::regclass
      AND c.conrelid <> 'public.parceiros'::regclass
  LOOP
    SELECT string_agg(quote_ident(a.attname), ',') INTO cols
    FROM unnest(r.conkey) k JOIN pg_attribute a ON a.attrelid = r.tabela AND a.attnum = k;
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tabela, r.conname);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (%s) REFERENCES public.empresas(id)',
                   r.tabela, r.conname, cols);
  END LOOP;
END $$;

-- 6) Remove a tabela antiga do tempo real e a aposenta
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='parceiros') THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.parceiros;
  END IF;
END $$;
ALTER TABLE public.parceiros RENAME TO parceiros_legado;
REVOKE ALL ON public.parceiros_legado FROM anon, authenticated;

-- 7) Visão de compatibilidade (mesmas colunas de antes; respeita o RLS de empresas)
CREATE VIEW public.parceiros WITH (security_invoker = true) AS
SELECT
  e.id, e.empresa_pai_id AS empresa_id, e.tipo_pessoa, e.is_cliente, e.is_fornecedor,
  e.cnpj_cpf AS documento, e.nome AS razao_social, e.titulo AS nome_fantasia,
  e.inscricao_estadual::text AS inscricao_estadual, e.email, e.telefone1 AS telefone, e.telefone2,
  e.cep, e.endereco, e.numero, e.complemento, e.bairro, e.cidade, e.uf, e.observacoes,
  e.cnae_principal_codigo, e.cnae_principal_descricao, e.cnaes_secundarios, e.porte,
  e.opcao_pelo_simples, e.opcao_pelo_mei, e.natureza_juridica, e.capital_social, e.qsa,
  e.data_inicio_atividade, e.situacao_cadastral, e.motivo_situacao_cadastral, e.status,
  e.dt_criacao, e.alterado_por, e.parceiro_pai_id, e.created_at, e.updated_at, e.criado_por,
  e.tipo_hierarquia, e.cobranca_canais, e.oferta_canais, e.classificacao_id, e.latitude, e.longitude
FROM public.empresas e
WHERE e.is_tenant = false;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.parceiros TO authenticated;
GRANT ALL ON public.parceiros TO service_role;

CREATE OR REPLACE FUNCTION public.parceiros_view_gravar() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.empresas WHERE id = OLD.id AND is_tenant = false;
    RETURN OLD;
  ELSIF TG_OP = 'INSERT' THEN
    NEW.id := COALESCE(NEW.id, gen_random_uuid());
    INSERT INTO public.empresas (
      id, empresa_pai_id, empresa_origem_id, is_tenant, is_cliente, is_fornecedor,
      nome, titulo, cnpj_cpf, tipo_pessoa, inscricao_estadual, email, telefone1, telefone2,
      cep, endereco, numero, complemento, bairro, cidade, uf, observacoes,
      cnae_principal_codigo, cnae_principal_descricao, cnaes_secundarios, porte,
      opcao_pelo_simples, opcao_pelo_mei, natureza_juridica, capital_social, qsa,
      data_inicio_atividade, situacao_cadastral, motivo_situacao_cadastral, status,
      criado_por, alterado_por, parceiro_pai_id, tipo_hierarquia,
      cobranca_canais, oferta_canais, classificacao_id, latitude, longitude
    ) VALUES (
      NEW.id, COALESCE(NEW.empresa_id, '04b99b3f-d612-499e-992f-572efcf30017'::uuid), NEW.empresa_id, false,
      COALESCE(NEW.is_cliente, true), COALESCE(NEW.is_fornecedor, false),
      NEW.razao_social, NEW.nome_fantasia, NEW.documento, COALESCE(NEW.tipo_pessoa, 'Jurídica'),
      NEW.inscricao_estadual, NEW.email, NEW.telefone, NEW.telefone2,
      NEW.cep, NEW.endereco, NEW.numero, NEW.complemento, NEW.bairro, NEW.cidade, NEW.uf, NEW.observacoes,
      NEW.cnae_principal_codigo, NEW.cnae_principal_descricao, COALESCE(NEW.cnaes_secundarios, '[]'::jsonb), NEW.porte,
      COALESCE(NEW.opcao_pelo_simples, false), COALESCE(NEW.opcao_pelo_mei, false), NEW.natureza_juridica,
      NEW.capital_social, COALESCE(NEW.qsa, '[]'::jsonb),
      NEW.data_inicio_atividade, NEW.situacao_cadastral, NEW.motivo_situacao_cadastral, COALESCE(NEW.status, true),
      NEW.criado_por, NEW.alterado_por, NEW.parceiro_pai_id, COALESCE(NEW.tipo_hierarquia, 'independente'),
      NEW.cobranca_canais, NEW.oferta_canais, NEW.classificacao_id, NEW.latitude, NEW.longitude
    );
    -- Contatos iniciais (o que a tabela antiga fazia)
    INSERT INTO public.cadastro_contatos (empresa_id, entidade, entidade_id, tipo, valor, principal)
    SELECT COALESCE(NEW.empresa_id, '04b99b3f-d612-499e-992f-572efcf30017'::uuid), 'parceiro', NEW.id, t, v, p FROM (VALUES
      ('telefone', NULLIF(trim(NEW.telefone),''), true),
      ('telefone', NULLIF(trim(NEW.telefone2),''), false),
      ('email', NULLIF(lower(trim(NEW.email)),''), true)) x(t, v, p)
    WHERE v IS NOT NULL AND char_length(v) >= 3
      AND (t <> 'email' OR v ~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$')
    ON CONFLICT (entidade, entidade_id, tipo, valor) DO NOTHING;
    RETURN NEW;
  ELSE
    UPDATE public.empresas SET
      empresa_pai_id = COALESCE(NEW.empresa_id, empresa_pai_id),
      is_cliente = COALESCE(NEW.is_cliente, false), is_fornecedor = COALESCE(NEW.is_fornecedor, false),
      nome = NEW.razao_social, titulo = NEW.nome_fantasia, cnpj_cpf = NEW.documento,
      tipo_pessoa = COALESCE(NEW.tipo_pessoa, 'Jurídica'), inscricao_estadual = NEW.inscricao_estadual,
      email = NEW.email, telefone1 = NEW.telefone, telefone2 = NEW.telefone2,
      cep = NEW.cep, endereco = NEW.endereco, numero = NEW.numero, complemento = NEW.complemento,
      bairro = NEW.bairro, cidade = NEW.cidade, uf = NEW.uf, observacoes = NEW.observacoes,
      cnae_principal_codigo = NEW.cnae_principal_codigo, cnae_principal_descricao = NEW.cnae_principal_descricao,
      cnaes_secundarios = NEW.cnaes_secundarios, porte = NEW.porte,
      opcao_pelo_simples = NEW.opcao_pelo_simples, opcao_pelo_mei = NEW.opcao_pelo_mei,
      natureza_juridica = NEW.natureza_juridica, capital_social = NEW.capital_social, qsa = NEW.qsa,
      data_inicio_atividade = NEW.data_inicio_atividade, situacao_cadastral = NEW.situacao_cadastral,
      motivo_situacao_cadastral = NEW.motivo_situacao_cadastral, status = NEW.status,
      alterado_por = NEW.alterado_por, parceiro_pai_id = NEW.parceiro_pai_id,
      tipo_hierarquia = COALESCE(NEW.tipo_hierarquia, 'independente'),
      cobranca_canais = NEW.cobranca_canais, oferta_canais = NEW.oferta_canais,
      classificacao_id = NEW.classificacao_id, latitude = NEW.latitude, longitude = NEW.longitude,
      updated_at = now()
    WHERE id = OLD.id AND is_tenant = false;
    RETURN NEW;
  END IF;
END $$;

CREATE TRIGGER parceiros_view_gravar
  INSTEAD OF INSERT OR UPDATE OR DELETE ON public.parceiros
  FOR EACH ROW EXECUTE FUNCTION public.parceiros_view_gravar();

CREATE INDEX IF NOT EXISTS empresas_pai_tenant_idx ON public.empresas (empresa_pai_id, is_tenant);
CREATE INDEX IF NOT EXISTS empresas_cnpj_idx ON public.empresas (cnpj_cpf);

-- Conferência: os dois números devem ser iguais
SELECT
  (SELECT count(*) FROM public.parceiros_backup_unificacao) AS parceiros_antes,
  (SELECT count(*) FROM public.empresas WHERE is_tenant = false) AS migrados_em_empresas;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------------
-- DESFAZER (somente se precisar voltar atrás, antes de cadastrar novos):
-- BEGIN;
-- DROP VIEW public.parceiros;
-- ALTER TABLE public.parceiros_legado RENAME TO parceiros;
-- -- (as chaves estrangeiras precisariam voltar para parceiros; peça o script de reversão)
-- COMMIT;
-- ---------------------------------------------------------------------
