-- Corrige a competência de rascunhos/notas com erro (ainda não transmitidas)
-- para o mês do vencimento do título. Notas autorizadas NÃO são alteradas:
-- precisam ser canceladas e reemitidas. data_competencia do título é mantida
-- (é a base do reajuste contratual).
-- 1) Conferência:
SELECT n.id, n.status, n.competencia AS atual, t.vencimento AS nova, t.descricao
FROM public.notas_fiscais n JOIN public.financeiro_titulos t ON t.id = n.titulo_id
WHERE n.status IN ('rascunho','erro') AND n.competencia IS DISTINCT FROM t.vencimento;
-- 2) Correção:
UPDATE public.notas_fiscais n SET competencia = t.vencimento
FROM public.financeiro_titulos t
WHERE t.id = n.titulo_id AND n.empresa_id = t.empresa_id
  AND n.status IN ('rascunho','erro') AND n.competencia IS DISTINCT FROM t.vencimento;
