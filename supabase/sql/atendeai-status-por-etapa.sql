-- Status do atendimento = nome da etapa do Kanban
-- 1. Flag de etapa de encerramento
ALTER TABLE public.kanban_etapas
  ADD COLUMN IF NOT EXISTS is_default_encerrado boolean NOT NULL DEFAULT false;

-- 2. Libera o campo status para receber qualquer nome de etapa
ALTER TABLE public.atendimentos DROP CONSTRAINT IF EXISTS atendimentos_status_check;

-- 3. (Opcional) Marca como encerramento as etapas com nome parecido
UPDATE public.kanban_etapas
   SET is_default_encerrado = true
 WHERE descricao ~* '(encerr|finaliz|conclu)';

-- 4. Sincroniza o status dos atendimentos existentes com o nome da etapa
UPDATE public.atendimentos a
   SET status = e.descricao
  FROM public.kanban_etapas e
 WHERE e.id = a.kanban_etapa_id
   AND e.descricao IS NOT NULL;

NOTIFY pgrst, 'reload schema';
