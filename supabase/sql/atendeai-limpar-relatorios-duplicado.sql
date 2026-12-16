-- Atende.ai — Remove o agrupador "Relatórios" antigo (duplicado, sem filhos)
-- Rode no SQL Editor do Supabase.
BEGIN;
DELETE FROM public.menu    WHERE funcoes_id = '25b25429-9a5e-4635-a36a-fc704b7e7329';
DELETE FROM public.funcoes WHERE id = '25b25429-9a5e-4635-a36a-fc704b7e7329'
  AND NOT EXISTS (SELECT 1 FROM public.funcoes WHERE funcoes_pai_id = '25b25429-9a5e-4635-a36a-fc704b7e7329');
COMMIT;
