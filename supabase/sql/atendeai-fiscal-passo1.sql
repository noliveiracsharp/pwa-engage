-- Atende.ai — Módulo Fiscal, Passo 1: campos fiscais em itens e empresas
ALTER TABLE public.itens
  ADD COLUMN IF NOT EXISTS ncm varchar(8),
  ADD COLUMN IF NOT EXISTS cest varchar(7),
  ADD COLUMN IF NOT EXISTS origem varchar(1),
  ADD COLUMN IF NOT EXISTS cfop_padrao varchar(4),
  ADD COLUMN IF NOT EXISTS csosn_cst varchar(4),
  ADD COLUMN IF NOT EXISTS lc116 varchar(10),
  ADD COLUMN IF NOT EXISTS cod_tributacao_municipio varchar(30),
  ADD COLUMN IF NOT EXISTS aliquota_iss numeric(5,2);

ALTER TABLE public.empresas
  ADD COLUMN IF NOT EXISTS inscricao_estadual varchar(20),
  ADD COLUMN IF NOT EXISTS inscricao_municipal varchar(20),
  ADD COLUMN IF NOT EXISTS crt varchar(1),
  ADD COLUMN IF NOT EXISTS codigo_ibge varchar(7),
  ADD COLUMN IF NOT EXISTS ambiente_fiscal varchar(12) DEFAULT 'homologacao',
  ADD COLUMN IF NOT EXISTS serie_nfe varchar(3) DEFAULT '1',
  ADD COLUMN IF NOT EXISTS numero_nfe_atual integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS serie_nfse varchar(5) DEFAULT '1',
  ADD COLUMN IF NOT EXISTS numero_nfse_atual integer DEFAULT 0;

DO $$ BEGIN
  ALTER TABLE public.itens ADD CONSTRAINT itens_origem_chk CHECK (origem IS NULL OR origem ~ '^[0-8]$');
  ALTER TABLE public.empresas ADD CONSTRAINT empresas_crt_chk CHECK (crt IS NULL OR crt IN ('1','2','3','4'));
  ALTER TABLE public.empresas ADD CONSTRAINT empresas_ambiente_chk CHECK (ambiente_fiscal IS NULL OR ambiente_fiscal IN ('homologacao','producao'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

NOTIFY pgrst, 'reload schema';
