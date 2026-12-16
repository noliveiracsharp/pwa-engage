-- Atende.ai — Ofertas: natureza dos itens, modalidades (à vista / a prazo / comodato) e recorrência mensal
-- Execute no SQL Editor do Supabase. Seguro para rodar mais de uma vez.

-- Linhas da oferta: produto | servico | recorrente
ALTER TABLE public.orcamento_itens ADD COLUMN IF NOT EXISTS natureza text NOT NULL DEFAULT 'produto';

-- Cabeçalho da oferta
ALTER TABLE public.orcamentos
  ADD COLUMN IF NOT EXISTS modalidade text NOT NULL DEFAULT 'prazo',           -- avista | prazo | comodato
  ADD COLUMN IF NOT EXISTS desconto_avista_tipo text DEFAULT 'percentual',     -- valor | percentual
  ADD COLUMN IF NOT EXISTS desconto_avista numeric(14,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS desconto_avista_valor numeric(14,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_avista numeric(14,2),
  ADD COLUMN IF NOT EXISTS taxa_instalacao numeric(14,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS taxa_instalacao_isenta boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS total_recorrente numeric(14,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS vigencia_meses integer DEFAULT 36,
  ADD COLUMN IF NOT EXISTS reajuste_indice text DEFAULT 'IPCA';

-- Linhas antigas herdam a natureza pelo tipo do item
UPDATE public.orcamento_itens oi
   SET natureza = CASE
     WHEN lower(it.tipo) LIKE '%recorr%' OR lower(it.tipo) LIKE '%mensal%' THEN 'recorrente'
     WHEN lower(it.tipo) LIKE 'serv%' THEN 'servico'
     ELSE 'produto' END
  FROM public.itens it
 WHERE it.id = oi.item_id AND oi.natureza = 'produto';

-- Se a coluna itens.tipo tiver uma restrição CHECK só com 'Produto'/'Serviço', libere o novo tipo:
DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'public.itens'::regclass AND contype = 'c'
              AND pg_get_constraintdef(oid) ILIKE '%tipo%'
  LOOP
    EXECUTE format('ALTER TABLE public.itens DROP CONSTRAINT %I', c);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
