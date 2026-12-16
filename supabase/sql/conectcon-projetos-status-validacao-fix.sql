-- Correção: libera o tipo de status "Aguardando validação" em projetos_status.
ALTER TABLE public.projetos_status DROP CONSTRAINT IF EXISTS projetos_status_tipo_check;
ALTER TABLE public.projetos_status ADD CONSTRAINT projetos_status_tipo_check
  CHECK (tipo IS NULL OR tipo IN ('a_fazer','progresso','validacao','concluido','erro'));
NOTIFY pgrst, 'reload schema';
