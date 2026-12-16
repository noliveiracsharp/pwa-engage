-- 1) Libera "Cotações" como função vinculável no Kanban (Integração e Cards).
UPDATE public.funcoes SET tabela_base = 'cotacoes'
 WHERE trim(both '/' from coalesce(path,'')) = 'cotacoes';

-- 2) Cria as 8 etapas no(s) quadro(s) chamado(s) "Compras" (não duplica se já existirem).
INSERT INTO public.kanban_etapas (kanban_nome_id, descricao, cor, ordem, status, is_default_ia, is_default_humano)
SELECT k.id, e.descricao, e.cor, e.ordem, true, false, false
FROM public.kanban_nome k
CROSS JOIN (VALUES
  ('Pendente','padrao',1),('Em cotação','amarelo',2),('Cotado','azul',3),
  ('Aguardando aprovação','violeta',4),('Aprovado','verde',5),('Pedido gerado','ciano',6),
  ('Reprovado','vermelho',7),('Cancelado','vermelho',8)) AS e(descricao, cor, ordem)
WHERE lower(k.nome) = 'compras'
  AND NOT EXISTS (SELECT 1 FROM public.kanban_etapas x WHERE x.kanban_nome_id = k.id AND lower(x.descricao) = lower(e.descricao));
