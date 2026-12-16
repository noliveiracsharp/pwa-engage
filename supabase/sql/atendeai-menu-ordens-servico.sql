-- Menu: Manutenções → Ordens de Serviço (OS) + Laudos Técnicos
-- Idempotente. Rode no SQL Editor e depois aperte F5.
DO $$
DECLARE pai uuid; os_id uuid;
BEGIN
  -- localiza o agrupador "Manutenções" (pelo path ou pelo nome)
  SELECT id INTO pai FROM public.funcoes
   WHERE funcoes_pai_id IS NULL
     AND (path = '/manutencoes' OR lower(descricao) IN ('manutenções','manutencoes'))
   ORDER BY (path = '/manutencoes') DESC LIMIT 1;
  IF pai IS NULL THEN RAISE EXCEPTION 'Item "Manutenções" não encontrado em funcoes'; END IF;

  -- o pai vira só agrupador; a tela de OS passa a ser um submenu
  UPDATE public.funcoes SET path = '' WHERE id = pai AND path = '/manutencoes';

  INSERT INTO public.funcoes (descricao, path, funcoes_pai_id, menu_ativo, status, ordem)
  SELECT 'Ordens de Serviço (OS)', '/manutencoes', pai, true, true, 1
  WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/manutencoes');
  UPDATE public.funcoes SET funcoes_pai_id = pai, menu_ativo = true, status = true, ordem = 1,
         descricao = 'Ordens de Serviço (OS)'
   WHERE path = '/manutencoes';
  SELECT id INTO os_id FROM public.funcoes WHERE path = '/manutencoes' LIMIT 1;

  -- Laudos logo depois da OS
  UPDATE public.funcoes SET ordem = 2 WHERE path = '/laudos' AND funcoes_pai_id = pai;
  -- a função de aprovação continua filha do agrupador, só de permissão
  UPDATE public.funcoes SET funcoes_pai_id = pai WHERE path = '/manutencoes/aprovar-levantamento';

  -- mesmas permissões do agrupador para a tela de OS
  INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
  SELECT m.perfil_id, os_id, m.can_read, m.can_create, m.can_update, m.can_delete
    FROM public.menu m WHERE m.funcoes_id = pai
     AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = os_id);
END $$;

NOTIFY pgrst, 'reload schema';
