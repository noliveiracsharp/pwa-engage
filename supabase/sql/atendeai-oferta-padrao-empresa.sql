-- Atende.ai — Libera "Definir como padrão da empresa" na Oferta digital
ALTER TABLE public.orcamentos_templates DROP CONSTRAINT IF EXISTS orcamentos_templates_tipo_check;
ALTER TABLE public.orcamentos_templates
  ADD CONSTRAINT orcamentos_templates_tipo_check
  CHECK (tipo IN ('CAPA','APRESENTACAO','CONTRATO','FECHAMENTO','ORCAMENTO','PADRAO_OFERTA'));
