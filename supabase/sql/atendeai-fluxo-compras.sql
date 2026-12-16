-- Fluxo de Compras: Manutenção (levantamento técnico) → aprovação do gestor → Cotação → Pedido/Oferta
-- Idempotente. Rode no SQL Editor.

ALTER TABLE public.manutencao_os
  ADD COLUMN IF NOT EXISTS levantamento jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS levantamento_status text NOT NULL DEFAULT 'rascunho',
  ADD COLUMN IF NOT EXISTS levantamento_historico jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS levantamento_enviado_em timestamptz,
  ADD COLUMN IF NOT EXISTS levantamento_decidido_em timestamptz,
  ADD COLUMN IF NOT EXISTS cotacao_id uuid;

ALTER TABLE public.cotacoes
  ADD COLUMN IF NOT EXISTS manutencao_os_id uuid REFERENCES public.manutencao_os(id) ON DELETE SET NULL;

-- Permissão "Aprovar levantamento técnico" (filha de Manutenções, fora do menu).
-- Inicialmente copia as permissões da tela pai; ajuste por perfil em Funções/Perfis.
DO $$
DECLARE pai uuid; nova uuid;
BEGIN
  SELECT id INTO pai FROM public.funcoes WHERE path = '/manutencoes' AND funcoes_pai_id IS NULL LIMIT 1;
  IF pai IS NULL THEN RETURN; END IF;
  INSERT INTO public.funcoes (descricao, path, funcoes_pai_id, menu_ativo, status, ordem)
  SELECT 'Manutenções — Aprovar levantamento técnico', '/manutencoes/aprovar-levantamento', pai, false, true, 90
  WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/manutencoes/aprovar-levantamento');
  SELECT id INTO nova FROM public.funcoes WHERE path = '/manutencoes/aprovar-levantamento' LIMIT 1;
  INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
  SELECT m.perfil_id, nova, m.can_read, m.can_create, m.can_update, m.can_delete
  FROM public.menu m WHERE m.funcoes_id = pai
    AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = nova);
END $$;

NOTIFY pgrst, 'reload schema';
