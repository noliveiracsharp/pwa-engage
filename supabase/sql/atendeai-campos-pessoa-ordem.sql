-- Sincroniza a ordem dos campos da pessoa com a configuração da empresa
UPDATE public.pessoas_camposperson pc
SET ordem = ec.ordem
FROM public.empresas_camposperson ec
JOIN public.pessoas p ON p.empresa_id = ec.empresa_id
WHERE pc.pessoa_id = p.id
  AND pc.chave = ec.chave
  AND (pc.ordem IS NULL OR pc.ordem <> ec.ordem);
