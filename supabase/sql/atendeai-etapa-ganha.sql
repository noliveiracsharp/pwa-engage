-- Marca etapas do Kanban como "Venda ganha / fechamento" (usado pela DRE do Board)
ALTER TABLE public.kanban_etapas ADD COLUMN IF NOT EXISTS etapa_ganha boolean NOT NULL DEFAULT false;

-- Ponto de partida: marca etapas cujo nome indica fechamento (ajuste depois em Configurar Kanban)
UPDATE public.kanban_etapas
   SET etapa_ganha = true
 WHERE etapa_ganha = false
   AND lower(descricao) ~ '(fechament|ganh|aprovad|ativa[cç]|assinad|contratad)';
