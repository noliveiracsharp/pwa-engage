-- Categoria "Informática & TI": classifica itens de informática já cadastrados
-- e preenche dados fiscais vazios (CFOP 5102, CSOSN 102, origem 0, NCM por tipo).
-- Vale para todas as empresas; cada item usa centro/conta da PRÓPRIA empresa_id.

-- 1) Marca a categoria nos itens de informática sem categoria
UPDATE public.itens SET categoria = 'Informática & TI'
WHERE coalesce(trim(categoria), '') = ''
  AND descricao ~* '(mini ?pc|computador|desktop|notebook|laptop|webcam|teclado|mouse|monitor|ssd|mem[oó]ria ram)';

-- 2) NCM sugerido por tipo de produto (só onde está vazio)
UPDATE public.itens SET ncm = CASE
    WHEN descricao ~* 'webcam' THEN '85258929'
    WHEN descricao ~* '(notebook|laptop)' THEN '84713012'
    WHEN descricao ~* 'teclado' THEN '84716053'
    WHEN descricao ~* 'mouse' THEN '84716052'
    WHEN descricao ~* 'monitor' THEN '85285200'
    ELSE '84715010' END
WHERE categoria = 'Informática & TI' AND coalesce(trim(ncm), '') = '';

-- 3) Dados fiscais padrão de revenda (Simples Nacional)
UPDATE public.itens SET
  cfop_padrao = coalesce(nullif(trim(cfop_padrao), ''), '5102'),
  csosn_cst   = coalesce(nullif(trim(csosn_cst), ''), '102'),
  origem      = coalesce(nullif(trim(origem::text), ''), '0')
WHERE categoria = 'Informática & TI' AND coalesce(tipo, 'Produto') NOT LIKE 'Serviço%';

-- 4) Centro de custo 3.1 e conta 1.1.03 da mesma empresa (só onde está vazio)
UPDATE public.itens i SET centro_custo_id = c.id
FROM public.centro_custo c
WHERE i.categoria = 'Informática & TI' AND i.centro_custo_id IS NULL
  AND c.empresa_id = i.empresa_id AND c.codigo = '3.1';

UPDATE public.itens i SET plano_contas_id = p.id
FROM public.plano_contas p
WHERE i.categoria = 'Informática & TI' AND i.plano_contas_id IS NULL
  AND p.empresa_id = i.empresa_id AND p.codigo = '1.1.03';
