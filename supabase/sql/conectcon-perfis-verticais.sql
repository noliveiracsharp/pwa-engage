-- =====================================================================
-- ConectCon HUB — Organização dos perfis por vertical (idempotente)
--   empresa_id IS NULL  => perfil PADRÃO do sistema (todas as empresas veem)
--   empresa_id = <id>   => perfil PERSONALIZADO da empresa
--   vertical: 'global' (Master) | 'geral' (empresa/administradora) | 'condominio'
-- Nenhum perfil é apagado: usuários e permissões (menu) continuam ligados.
-- =====================================================================
BEGIN;

ALTER TABLE public.perfil ADD COLUMN IF NOT EXISTS vertical text NOT NULL DEFAULT 'geral';
ALTER TABLE public.perfil DROP CONSTRAINT IF EXISTS perfil_vertical_chk;
ALTER TABLE public.perfil ADD CONSTRAINT perfil_vertical_chk
  CHECK (vertical IN ('global','geral','condominio'));

-- 1) Master = global
UPDATE public.perfil SET vertical = 'global', empresa_id = NULL WHERE ordem = 0;

-- 2) Perfis de condomínio viram PADRÃO do sistema (empresa_id NULL)
UPDATE public.perfil
   SET vertical = 'condominio', empresa_id = NULL
 WHERE lower(trim(descricao)) IN ('síndico','sindico','subsíndico','subsindico',
                                  'conselho','conselheiro','portaria','porteiro','morador');

-- 3) Perfis corporativos da ConectCon HUB viram PADRÃO 'geral'
--    (Administrador, Financeiro, Comprador, Gerente, Comercial, Técnico...)
UPDATE public.perfil
   SET vertical = 'geral', empresa_id = NULL
 WHERE empresa_id = '04b99b3f-d612-499e-992f-572efcf30017'
   AND vertical = 'geral'
   AND ordem <> 0;

-- 4) Duplicatas de "Administrador" nas outras empresas continuam como
--    personalizadas daquela empresa (não apagamos para não quebrar usuários).
--    Para consolidar manualmente depois, use a consulta do final.

-- 5) Índice para listagem rápida
CREATE INDEX IF NOT EXISTS perfil_vertical_empresa_idx ON public.perfil (vertical, empresa_id);

COMMIT;

-- Conferência
SELECT vertical,
       CASE WHEN empresa_id IS NULL THEN 'PADRÃO' ELSE 'PERSONALIZADO' END AS tipo,
       descricao, ordem, empresa_id
  FROM public.perfil
 ORDER BY vertical, tipo, descricao;
