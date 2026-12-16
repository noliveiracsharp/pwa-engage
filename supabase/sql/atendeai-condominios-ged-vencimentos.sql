-- GED de condomínios: antecedência de aviso por documento, emissor e número.
ALTER TABLE public.cond_documentos
  ADD COLUMN IF NOT EXISTS dias_antecedencia integer CHECK (dias_antecedencia IS NULL OR dias_antecedencia BETWEEN 0 AND 3650),
  ADD COLUMN IF NOT EXISTS emissor text,
  ADD COLUMN IF NOT EXISTS numero_registro text;

ALTER TABLE public.cond_documentos_categorias
  ADD COLUMN IF NOT EXISTS dias_alerta_padrao integer NOT NULL DEFAULT 30 CHECK (dias_alerta_padrao BETWEEN 0 AND 3650);

-- Sugestões iniciais: laudos (AVCB, SPDA) 90 dias, apólices 45 dias.
UPDATE public.cond_documentos_categorias SET dias_alerta_padrao = 90 WHERE codigo = 'laudos' AND dias_alerta_padrao = 30;
UPDATE public.cond_documentos_categorias SET dias_alerta_padrao = 45 WHERE codigo = 'apolices' AND dias_alerta_padrao = 30;

CREATE INDEX IF NOT EXISTS cond_documentos_vencimento_idx ON public.cond_documentos (condominio_id, data_vencimento) WHERE data_vencimento IS NOT NULL;

-- As políticas RLS existentes de cond_documentos continuam valendo (colunas novas herdam o mesmo acesso).
NOTIFY pgrst, 'reload schema';
