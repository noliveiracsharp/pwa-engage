-- Acesso de prestadores, colaboradores e visitantes da unidade (agenda semanal + anúncio pela portaria)
ALTER TABLE public.cond_unidades_vinculos
  ADD COLUMN IF NOT EXISTS anunciado_portaria boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS acesso_agenda jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS acesso_inicio date,
  ADD COLUMN IF NOT EXISTS acesso_fim date,
  ADD COLUMN IF NOT EXISTS tipo_servico text,
  ADD COLUMN IF NOT EXISTS servico_descricao text,
  ADD COLUMN IF NOT EXISTS telefone_fixo text,
  ADD COLUMN IF NOT EXISTS facial_sincronizar boolean NOT NULL DEFAULT false;

ALTER TABLE public.cond_unidades_vinculos DROP CONSTRAINT IF EXISTS cond_vinc_vigencia_ok;
ALTER TABLE public.cond_unidades_vinculos ADD CONSTRAINT cond_vinc_vigencia_ok
  CHECK (acesso_fim IS NULL OR acesso_inicio IS NULL OR acesso_fim >= acesso_inicio);

-- Quem precisa ser anunciado nunca vai para o leitor facial.
CREATE OR REPLACE FUNCTION public.cond_vinc_facial_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.anunciado_portaria OR NOT COALESCE(NEW.controle_acesso, true)
     OR (NEW.acesso_fim IS NOT NULL AND NEW.acesso_fim < current_date) THEN
    NEW.facial_sincronizar := false;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_cond_vinc_facial_guard ON public.cond_unidades_vinculos;
CREATE TRIGGER trg_cond_vinc_facial_guard BEFORE INSERT OR UPDATE ON public.cond_unidades_vinculos
  FOR EACH ROW EXECUTE FUNCTION public.cond_vinc_facial_guard();

-- Familiares e titulares continuam com acesso livre (sem anúncio).
UPDATE public.cond_unidades_vinculos SET anunciado_portaria = false
 WHERE papel IN ('proprietario','inquilino','preposto','familiar');

NOTIFY pgrst, 'reload schema';
