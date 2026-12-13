-- Reembolsos: fornecedor (cadastro em public.empresas) e parcelamento no cartão pessoal.
-- Idempotente. Colunas opcionais com padrão: o Agente do WhatsApp e despesas antigas seguem iguais.
ALTER TABLE public.despesas_lancamentos
  ADD COLUMN IF NOT EXISTS fornecedor_id uuid REFERENCES public.empresas(id),
  ADD COLUMN IF NOT EXISTS parcelas integer NOT NULL DEFAULT 1;

DO $$ BEGIN
  ALTER TABLE public.despesas_lancamentos
    ADD CONSTRAINT despesas_lancamentos_parcelas_chk CHECK (parcelas BETWEEN 1 AND 24);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS despesas_lancamentos_fornecedor_idx ON public.despesas_lancamentos(fornecedor_id);
