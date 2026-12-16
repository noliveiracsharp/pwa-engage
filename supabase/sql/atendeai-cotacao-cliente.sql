-- Vincula o cliente (parceiro) diretamente à Cotação, para a Oferta gerada já vir com o cliente.
ALTER TABLE public.cotacoes ADD COLUMN IF NOT EXISTS parceiro_id uuid REFERENCES public.parceiros(id) ON DELETE SET NULL;

-- Preenche cotações antigas a partir do Laudo Técnico de origem.
UPDATE public.cotacoes c SET parceiro_id = l.parceiro_id
FROM public.laudos_tecnicos l
WHERE c.parceiro_id IS NULL AND c.laudo_id = l.id AND l.parceiro_id IS NOT NULL;

-- Preenche pelo nome escolhido no cabeçalho (razão social ou nome fantasia).
UPDATE public.cotacoes c SET parceiro_id = p.id
FROM public.parceiros p
WHERE c.parceiro_id IS NULL AND p.empresa_id = c.empresa_id
  AND (lower(trim(c.titulo)) = lower(trim(p.razao_social)) OR lower(trim(c.titulo)) = lower(trim(p.nome_fantasia)));

-- Ofertas já geradas de cotações sem cliente recebem o cliente da cotação.
UPDATE public.orcamentos o SET parceiro_id = c.parceiro_id
FROM public.cotacoes c
WHERE c.orcamento_id = o.id AND o.parceiro_id IS NULL AND c.parceiro_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
