-- Ofertas: desconto por item, início de cobrança por item recorrente, selo "enviada ao cliente"
-- + menu do relatório Envios e Leituras. Rode no SQL Editor do Supabase. Seguro para rodar mais de uma vez.

ALTER TABLE public.orcamento_itens ADD COLUMN IF NOT EXISTS desconto_linha numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE public.orcamento_itens ADD COLUMN IF NOT EXISTS dt_inicio_faturamento date;
ALTER TABLE public.orcamentos ADD COLUMN IF NOT EXISTS enviada_em timestamptz;
ALTER TABLE public.orcamentos ADD COLUMN IF NOT EXISTS enviada_canal text;

-- Ofertas já enviadas antes deste script: usa o último envio registrado no histórico.
UPDATE public.orcamentos o
SET enviada_em = i.created_at, enviada_canal = i.tipo
FROM (
  SELECT DISTINCT ON (orcamento_id) orcamento_id, created_at, tipo
  FROM public.orcamento_interacoes
  WHERE tipo IN ('email', 'whatsapp') AND descricao ILIKE 'Oferta enviada%'
  ORDER BY orcamento_id, created_at DESC
) i
WHERE i.orcamento_id = o.id AND o.enviada_em IS NULL;

NOTIFY pgrst, 'reload schema';

-- Menu: Relatórios → Envios e Leituras
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status)
SELECT 'Envios e Leituras', '/relatorios/envios', 'mail-check', true, 9, true
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/relatorios/envios');

UPDATE public.funcoes
SET funcoes_pai_id = (SELECT id FROM public.funcoes WHERE descricao = 'Relatórios' AND path IS NULL LIMIT 1),
    menu_ativo = true, status = true
WHERE path = '/relatorios/envios';

-- Libera para perfis Administrador; os demais perfis você marca em Funções/Perfis.
INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
SELECT p.id, f.id, true, false, false, false
FROM public.perfil p
JOIN public.funcoes f ON f.path = '/relatorios/envios'
WHERE p.descricao ILIKE 'administrador%'
  AND NOT EXISTS (SELECT 1 FROM public.menu m WHERE m.perfil_id = p.id AND m.funcoes_id = f.id);
