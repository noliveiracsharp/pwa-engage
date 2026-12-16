-- =====================================================================
-- ConectCon HUB — Higienização do perfil "Administrador" duplicado
-- Rode DEPOIS de conectcon-perfis-verticais.sql. Tudo em uma transação:
-- se algo falhar, nada é alterado.
-- =====================================================================
BEGIN;

DO $$
DECLARE
  v_padrao uuid;
  v_usuarios int := 0;
  v_perfis int := 0;
  r record;
BEGIN
  -- 1) Administrador padrão (empresa_id NULL); se não houver, promove um existente
  SELECT id INTO v_padrao FROM public.perfil
   WHERE lower(trim(descricao)) = 'administrador'
   ORDER BY (empresa_id IS NULL) DESC, ordem ASC
   LIMIT 1;

  IF v_padrao IS NULL THEN
    INSERT INTO public.perfil (descricao, ordem, status, empresa_id, vertical)
    VALUES ('Administrador', 1, true, NULL, 'geral') RETURNING id INTO v_padrao;
  ELSE
    UPDATE public.perfil SET empresa_id = NULL, vertical = 'geral', status = true
     WHERE id = v_padrao;
  END IF;

  -- 2) Padrão com todas as funções liberadas
  INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete, status)
  SELECT v_padrao, f.id, true, true, true, true, true
    FROM public.funcoes f
   WHERE f.status IS DISTINCT FROM false
     AND NOT EXISTS (SELECT 1 FROM public.menu m WHERE m.perfil_id = v_padrao AND m.funcoes_id = f.id);

  -- 3) Usuários dos duplicados passam para o padrão
  UPDATE public.usuarios SET perfil_id = v_padrao
   WHERE perfil_id IN (SELECT id FROM public.perfil
                        WHERE id <> v_padrao AND lower(trim(descricao)) = 'administrador');
  GET DIAGNOSTICS v_usuarios = ROW_COUNT;

  -- 4) Acesso a quadros Kanban
  IF to_regclass('public.perfil_kanban') IS NOT NULL THEN
    DELETE FROM public.perfil_kanban pk
     WHERE pk.perfil_id IN (SELECT id FROM public.perfil
                             WHERE id <> v_padrao AND lower(trim(descricao)) = 'administrador')
       AND EXISTS (SELECT 1 FROM public.perfil_kanban p2
                    WHERE p2.kanban_nome_id = pk.kanban_nome_id AND p2.perfil_id = v_padrao);
    UPDATE public.perfil_kanban SET perfil_id = v_padrao
     WHERE perfil_id IN (SELECT id FROM public.perfil
                          WHERE id <> v_padrao AND lower(trim(descricao)) = 'administrador');
  END IF;

  -- 5) Qualquer outra tabela com perfil_id apontando para os duplicados
  FOR r IN
    SELECT c.table_name FROM information_schema.columns c
     JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
     WHERE c.table_schema = 'public' AND c.column_name = 'perfil_id' AND t.table_type = 'BASE TABLE'
       AND c.table_name NOT IN ('usuarios','menu','perfil_kanban')
  LOOP
    BEGIN
      EXECUTE format('UPDATE public.%I SET perfil_id = $1 WHERE perfil_id IN (SELECT id FROM public.perfil WHERE id <> $1 AND lower(trim(descricao)) = ''administrador'')', r.table_name)
        USING v_padrao;
    EXCEPTION WHEN unique_violation THEN
      EXECUTE format('DELETE FROM public.%I WHERE perfil_id IN (SELECT id FROM public.perfil WHERE id <> $1 AND lower(trim(descricao)) = ''administrador'')', r.table_name)
        USING v_padrao;
    END;
  END LOOP;

  -- 6) Permissões e perfis duplicados
  DELETE FROM public.menu
   WHERE perfil_id IN (SELECT id FROM public.perfil
                        WHERE id <> v_padrao AND lower(trim(descricao)) = 'administrador');
  DELETE FROM public.perfil WHERE id <> v_padrao AND lower(trim(descricao)) = 'administrador';
  GET DIAGNOSTICS v_perfis = ROW_COUNT;

  RAISE NOTICE 'Administrador padrão: % | usuários migrados: % | duplicados removidos: %', v_padrao, v_usuarios, v_perfis;
END $$;

-- 7) Novas empresas não criam mais um "Administrador" próprio
DROP TRIGGER IF EXISTS trg_provisionar_empresa_admin ON public.empresas;
DROP FUNCTION IF EXISTS public.trg_provisionar_empresa_admin();

CREATE OR REPLACE FUNCTION public.provisionar_admin_empresa(p_empresa_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM public.perfil
   WHERE empresa_id IS NULL AND lower(trim(descricao)) = 'administrador'
   LIMIT 1;
$$;

COMMIT;

-- Conferência
SELECT p.descricao, p.vertical,
       CASE WHEN p.empresa_id IS NULL THEN 'PADRÃO' ELSE 'PERSONALIZADO' END AS tipo,
       p.ordem, (SELECT count(*) FROM public.usuarios u WHERE u.perfil_id = p.id) AS usuarios
  FROM public.perfil p
 ORDER BY p.vertical, tipo, p.ordem, p.descricao;
