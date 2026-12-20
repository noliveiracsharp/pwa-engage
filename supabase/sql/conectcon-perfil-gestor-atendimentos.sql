-- Perfil gestor em Atendimentos. Rode inteiro após conectcon-perfil-gestor.sql
-- e conectcon-atendimentos-tela-procedures.sql. Reaplicável, sem alterar perfis/dados.
BEGIN;

-- Um único predicado para a lista, busca, mensagem, histórico e ações.
-- SECURITY DEFINER evita recursão entre RLS do chamado e dos participantes.
CREATE OR REPLACE FUNCTION public.app_atendimento_no_escopo(a public.atendimentos)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE j jsonb := to_jsonb(a); eu uuid := public.app_meu_usuario_id();
        kb uuid := nullif(coalesce(j->>'kanban_nome_id',j->>'kanban_id'),'')::uuid;
        resp text := nullif(coalesce(j->>'usuario_responsavel_id',j->>'responsavel_id'),'');
        perfil_atual uuid; permitido boolean;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF public.app_is_master() THEN RETURN true; END IF;
  IF a.empresa_id IS DISTINCT FROM public.app_usuario_empresa_id() OR eu IS NULL THEN RETURN false; END IF;
  IF public.app_ve_tudo() THEN RETURN true; END IF;
  IF resp = eu::text OR EXISTS (SELECT 1 FROM public.atendimentos_participantes p WHERE p.atendimento_id=a.id AND p.usuario_id=eu) THEN RETURN true; END IF;
  IF resp IS NOT NULL THEN RETURN false; END IF;
  -- Sem responsável: mantém triagem e filas do perfil, nunca os departamentos proibidos.
  IF kb IS NULL OR to_regclass('public.perfil_kanban') IS NULL THEN RETURN true; END IF;
  SELECT u.perfil_id INTO perfil_atual FROM public.usuarios u WHERE u.id=eu;
  EXECUTE 'SELECT NOT EXISTS (SELECT 1 FROM public.perfil_kanban WHERE kanban_nome_id=$1)
           OR EXISTS (SELECT 1 FROM public.perfil_kanban WHERE kanban_nome_id=$1 AND perfil_id=$2)'
    INTO permitido USING kb, perfil_atual;
  RETURN coalesce(permitido,false);
END $$;

CREATE OR REPLACE FUNCTION public.app_atendimento_visivel(p_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT public.app_atendimento_no_escopo(a) FROM public.atendimentos a WHERE a.id=p_id),false);
$$;
REVOKE ALL ON FUNCTION public.app_atendimento_no_escopo(public.atendimentos), public.app_atendimento_visivel(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.app_atendimento_no_escopo(public.atendimentos), public.app_atendimento_visivel(uuid) TO authenticated, service_role;

CREATE INDEX IF NOT EXISTS idx_atend_escopo_responsavel ON public.atendimentos(empresa_id,usuario_responsavel_id);
CREATE INDEX IF NOT EXISTS idx_atend_escopo_participante ON public.atendimentos_participantes(usuario_id,atendimento_id);

-- RESTRICTIVE: soma-se às permissões atuais, sem conceder criar/editar/apagar.
ALTER TABLE public.atendimentos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS atendimentos_escopo_gestor ON public.atendimentos;
CREATE POLICY atendimentos_escopo_gestor ON public.atendimentos AS RESTRICTIVE FOR ALL TO authenticated
USING (public.app_atendimento_no_escopo(atendimentos))
WITH CHECK (auth.uid() IS NOT NULL AND (public.app_is_master() OR empresa_id=public.app_usuario_empresa_id()));

-- Filhas também protegidas: um ID conhecido não permite ler mensagens nem inserir
-- a si próprio como participante de uma conversa privada de um colega.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['atendimentos_mensagem','atendimentos_mensagem_original','atendimentos_participantes','atendimentos_etiqueta','atendimentos_checklists'] LOOP
    IF to_regclass('public.'||t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I(atendimento_id)', 'idx_gestor_'||t,t);
      EXECUTE format('DROP POLICY IF EXISTS atendimento_pai_escopo_gestor ON public.%I',t);
      EXECUTE format('CREATE POLICY atendimento_pai_escopo_gestor ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (public.app_atendimento_visivel(atendimento_id)) WITH CHECK (public.app_atendimento_visivel(atendimento_id))',t);
      -- RESTRICTIVE sozinha nega tudo: tabela sem regra que permita recebe a permissão base no mesmo escopo.
      EXECUTE format('DROP POLICY IF EXISTS atendimento_pai_acesso ON public.%I',t);
      IF NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=t AND p.permissive='PERMISSIVE') THEN
        EXECUTE format('CREATE POLICY atendimento_pai_acesso ON public.%I FOR ALL TO authenticated USING (public.app_atendimento_visivel(atendimento_id)) WITH CHECK (public.app_atendimento_visivel(atendimento_id))',t);
      END IF;
    END IF;
  END LOOP;
END $$;

-- A lista v2 e o selo são DEFINER: adiciona a regra ANTES do LIMIT e da contagem,
-- preservando exatamente a versão instalada, índices, campos e interpretação de encerrados.
DO $$ DECLARE f regprocedure; fonte text; nova text; nome text; BEGIN
  FOREACH nome IN ARRAY ARRAY['public.fn_atendimentos_painel_v2(uuid)','public.fn_atendimentos_selo(uuid)'] LOOP
    f:=to_regprocedure(nome);
    IF f IS NULL THEN
      IF nome LIKE '%painel_v2%' THEN RAISE EXCEPTION 'Instale primeiro conectcon-atendimentos-tela-procedures.sql'; END IF;
      CONTINUE;
    END IF;
    fonte:=pg_get_functiondef(f);
    IF position('app_atendimento_visivel' IN fonte)>0 THEN CONTINUE; END IF;
    nova:=regexp_replace(fonte,'(where\s+([xa])\.encerrado_em\s+is\s+null)', '\1 AND public.app_atendimento_visivel(\2.id)', 'i');
    IF nova=fonte THEN RAISE EXCEPTION 'Versão incompatível de %. Nenhuma mudança foi aplicada.',nome; END IF;
    EXECUTE nova;
  END LOOP;
END $$;

-- Busca e as demais consultas existentes são INVOKER: a mesma RLS cobre todos os modos,
-- inclusive se o cliente tentar fornecer o ID de outro usuário ou pedir Todos.
-- Este diagnóstico por contato é DEFINER na versão anterior; mantém sua assinatura,
-- mas passa a respeitar as políticas, sem afetar a prevenção de duplicidade na abertura.
DO $$ BEGIN
  IF to_regprocedure('public.fn_atendimentos_duplicados_contato(uuid)') IS NOT NULL THEN
    ALTER FUNCTION public.fn_atendimentos_duplicados_contato(uuid) SECURITY INVOKER;
  END IF;
END $$;

-- Exclusão compilada não pode contornar a nova regra (mantém can_delete existente).
DO $$ DECLARE fonte text; BEGIN
  IF to_regprocedure('public.excluir_atendimento(uuid)') IS NOT NULL THEN
    fonte:=pg_get_functiondef('public.excluir_atendimento(uuid)'::regprocedure);
    IF position('app_atendimento_visivel' IN fonte)=0 THEN
      fonte:=regexp_replace(fonte,'(BEGIN)', E'\\1\n IF NOT public.app_atendimento_visivel(p_id) THEN RAISE EXCEPTION ''Sem acesso a este atendimento''; END IF;', 'i');
      EXECUTE fonte;
    END IF;
    REVOKE ALL ON FUNCTION public.excluir_atendimento(uuid) FROM public, anon;
    GRANT EXECUTE ON FUNCTION public.excluir_atendimento(uuid) TO authenticated;
  END IF;
END $$;

NOTIFY pgrst,'reload schema';
COMMIT;
