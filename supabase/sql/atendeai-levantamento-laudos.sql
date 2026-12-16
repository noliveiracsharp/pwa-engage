-- Levantamento Técnico com grupos e aprovação do gestor (tela Laudos Técnicos). Idempotente.
ALTER TABLE laudos_tecnicos ADD COLUMN IF NOT EXISTS levantamento_status text DEFAULT 'rascunho';
ALTER TABLE laudos_tecnicos ADD COLUMN IF NOT EXISTS levantamento_historico jsonb DEFAULT '[]'::jsonb;
ALTER TABLE laudos_tecnicos ADD COLUMN IF NOT EXISTS levantamento_enviado_em timestamptz;
ALTER TABLE laudos_tecnicos ADD COLUMN IF NOT EXISTS levantamento_decidido_em timestamptz;
ALTER TABLE laudos_itens ADD COLUMN IF NOT EXISTS grupo text;
ALTER TABLE cotacoes_itens ADD COLUMN IF NOT EXISTS grupo text;

-- Laudos já enviados para cotação ficam marcados como "Cotação gerada"
UPDATE laudos_tecnicos l SET levantamento_status = 'cotacao_gerada'
 WHERE EXISTS (SELECT 1 FROM cotacoes c WHERE c.laudo_id = l.id) AND COALESCE(levantamento_status,'rascunho') = 'rascunho';

-- Permissão "Aprovar levantamento técnico" (filha de Laudos Técnicos, fora do menu), copiando permissões atuais
DO $$
DECLARE pai uuid; nova uuid;
BEGIN
  SELECT id INTO pai FROM public.funcoes WHERE path = '/laudos' LIMIT 1;
  IF pai IS NULL THEN RAISE EXCEPTION 'Item "/laudos" não encontrado em funcoes'; END IF;
  INSERT INTO public.funcoes (descricao, path, funcoes_pai_id, menu_ativo, status, ordem)
  SELECT 'Laudos — Aprovar levantamento técnico', '/laudos/aprovar-levantamento', pai, false, true, 99
  WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/laudos/aprovar-levantamento');
  SELECT id INTO nova FROM public.funcoes WHERE path = '/laudos/aprovar-levantamento' LIMIT 1;
  INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
  SELECT m.perfil_id, nova, m.can_read, m.can_create, m.can_update, m.can_delete
    FROM public.menu m WHERE m.funcoes_id = pai
     AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = nova);
END $$;

-- Tira do menu a "Ordens de Serviço (OS)" (a tela continua existindo para manutenção de equipamentos)
UPDATE public.funcoes SET menu_ativo = false WHERE path = '/manutencoes' AND funcoes_pai_id IS NOT NULL;
