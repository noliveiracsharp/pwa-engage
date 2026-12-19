-- =====================================================================
-- ConectCon HUB — Perfil gestor em Projetos e Tarefas
-- Rode inteiro no SQL Editor, depois de conectcon-perfil-gestor.sql.
-- Reaplicável: pode rodar mais de uma vez. Não altera perfis nem apaga dados.
--
--   Perfil de gestão ligado (ou Master) => vê todos os projetos, tarefas e atividades da empresa.
--   Perfil de gestão desligado          => vê só o que acompanha:
--       * tarefa em que é responsável ou que ele abriu;
--       * tarefa em que é responsável por alguma atividade;
--       * todas as tarefas do projeto em que é o Gestor do projeto ou que ele criou;
--       * o projeto de qualquer tarefa acima.
--   Tarefa sem responsável fica só com a gestão, até alguém ser apontado.
--
-- A regra vale no banco para toda leitura (lista, quadro, relatórios, Planner e painel inicial).
-- Atividades, checklists, anexos, dependências e comentários seguem a tarefa.
-- Permissões de criar, alterar e excluir do perfil continuam valendo: a chave não concede nada.
-- O link público do cliente e as automações do servidor não são afetados.
-- =====================================================================
BEGIN;

DO $$ BEGIN
  IF to_regprocedure('public.app_ve_tudo()') IS NULL OR to_regprocedure('public.app_meu_usuario_id()') IS NULL THEN
    RAISE EXCEPTION 'Rode primeiro o script conectcon-perfil-gestor.sql.';
  END IF;
END $$;

-- 1) Colunas de autoria e responsáveis (as que já existem são preservadas).
ALTER TABLE public.projetos ADD COLUMN IF NOT EXISTS gestor_id uuid;
ALTER TABLE public.projetos ADD COLUMN IF NOT EXISTS criado_por uuid;
ALTER TABLE public.projetos_tarefas ADD COLUMN IF NOT EXISTS criado_por uuid;
ALTER TABLE public.projetos_tarefas ADD COLUMN IF NOT EXISTS responsaveis uuid[] NOT NULL DEFAULT '{}';

-- Tarefas antigas com um único responsável passam a constar na lista de responsáveis.
DO $$ DECLARE c text; BEGIN
  SELECT column_name INTO c FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'projetos_tarefas'
     AND column_name IN ('usuario_id', 'responsavel_id', 'usuarios_id') AND udt_name = 'uuid'
   ORDER BY array_position(ARRAY['usuario_id', 'responsavel_id', 'usuarios_id'], column_name::text) LIMIT 1;
  IF c IS NOT NULL THEN
    EXECUTE format('UPDATE public.projetos_tarefas SET responsaveis = ARRAY[%1$I]
                     WHERE %1$I IS NOT NULL AND cardinality(responsaveis) = 0', c);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_proj_tarefas_responsaveis ON public.projetos_tarefas USING gin (responsaveis);
CREATE INDEX IF NOT EXISTS idx_proj_tarefas_criado_por ON public.projetos_tarefas (criado_por);
CREATE INDEX IF NOT EXISTS idx_proj_tarefas_projeto ON public.projetos_tarefas (projeto_id);
CREATE INDEX IF NOT EXISTS idx_proj_ativ_responsaveis ON public.projetos_atividades USING gin (responsaveis);
CREATE INDEX IF NOT EXISTS idx_proj_ativ_tarefa ON public.projetos_atividades (tarefa_id);
CREATE INDEX IF NOT EXISTS idx_projetos_gestor ON public.projetos (gestor_id);
CREATE INDEX IF NOT EXISTS idx_projetos_criado_por ON public.projetos (criado_por);

-- 2) Quem criou: projeto sempre; tarefa só quando quem cria não é gestor
--    (assim ele continua vendo o que abriu, sem mudar os avisos de quem já é gestor).
CREATE OR REPLACE FUNCTION public.trg_projetos_autoria() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.criado_por IS NULL AND auth.uid() IS NOT NULL
     AND (TG_TABLE_NAME = 'projetos' OR NOT public.app_ve_tudo()) THEN
    NEW.criado_por := public.app_meu_usuario_id();
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS projetos_autoria ON public.projetos;
CREATE TRIGGER projetos_autoria BEFORE INSERT ON public.projetos
  FOR EACH ROW EXECUTE FUNCTION public.trg_projetos_autoria();
DROP TRIGGER IF EXISTS projetos_tarefas_autoria ON public.projetos_tarefas;
CREATE TRIGGER projetos_tarefas_autoria BEFORE INSERT ON public.projetos_tarefas
  FOR EACH ROW EXECUTE FUNCTION public.trg_projetos_autoria();

-- 3) Conjuntos do usuário logado. SECURITY DEFINER evita recursão entre as políticas
--    de projetos, tarefas e atividades; cada um devolve só o que é do próprio usuário.
CREATE OR REPLACE FUNCTION public.app_projetos_meus() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id FROM public.projetos p, (SELECT public.app_meu_usuario_id() AS eu) m
   WHERE m.eu IS NOT NULL AND (p.gestor_id = m.eu OR p.criado_por = m.eu);
$$;

CREATE OR REPLACE FUNCTION public.app_tarefas_visiveis() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH m AS (SELECT public.app_meu_usuario_id() AS eu)
  SELECT t.id FROM public.projetos_tarefas t, m
   WHERE m.eu IS NOT NULL AND (t.criado_por = m.eu OR t.responsaveis @> ARRAY[m.eu])
  UNION
  SELECT a.tarefa_id FROM public.projetos_atividades a, m
   WHERE m.eu IS NOT NULL AND a.responsaveis @> ARRAY[m.eu]
  UNION
  SELECT t.id FROM public.projetos_tarefas t
   WHERE t.projeto_id IN (SELECT public.app_projetos_meus());
$$;

CREATE OR REPLACE FUNCTION public.app_atividades_visiveis() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.id FROM public.projetos_atividades a
   WHERE a.tarefa_id IN (SELECT public.app_tarefas_visiveis());
$$;

CREATE OR REPLACE FUNCTION public.app_projetos_visiveis() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.app_projetos_meus()
  UNION
  SELECT t.projeto_id FROM public.projetos_tarefas t
   WHERE t.projeto_id IS NOT NULL AND t.id IN (SELECT public.app_tarefas_visiveis());
$$;

REVOKE ALL ON FUNCTION public.app_projetos_meus(), public.app_tarefas_visiveis(),
  public.app_atividades_visiveis(), public.app_projetos_visiveis() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.app_projetos_meus(), public.app_tarefas_visiveis(),
  public.app_atividades_visiveis(), public.app_projetos_visiveis() TO authenticated, service_role;

-- 4) Políticas RESTRITIVAS: somam-se (AND) às atuais, sem conceder criar/alterar/excluir.
--    Os subselects são avaliados uma vez por consulta, não por linha.
ALTER TABLE public.projetos_tarefas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tarefas_escopo_gestor ON public.projetos_tarefas;
CREATE POLICY tarefas_escopo_gestor ON public.projetos_tarefas AS RESTRICTIVE FOR SELECT TO authenticated
USING ((SELECT public.app_ve_tudo())
       OR criado_por = (SELECT public.app_meu_usuario_id())
       OR responsaveis @> ARRAY[(SELECT public.app_meu_usuario_id())]
       OR id IN (SELECT public.app_tarefas_visiveis()));

ALTER TABLE public.projetos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS projetos_escopo_gestor ON public.projetos;
CREATE POLICY projetos_escopo_gestor ON public.projetos AS RESTRICTIVE FOR SELECT TO authenticated
USING ((SELECT public.app_ve_tudo())
       OR gestor_id = (SELECT public.app_meu_usuario_id())
       OR criado_por = (SELECT public.app_meu_usuario_id())
       OR id IN (SELECT public.app_projetos_visiveis()));

-- Excluir o projeto apaga as tarefas de todos: só a gestão, o Gestor do projeto ou quem o criou.
DROP POLICY IF EXISTS projetos_excluir_gestor ON public.projetos;
CREATE POLICY projetos_excluir_gestor ON public.projetos AS RESTRICTIVE FOR DELETE TO authenticated
USING ((SELECT public.app_ve_tudo())
       OR gestor_id = (SELECT public.app_meu_usuario_id())
       OR criado_por = (SELECT public.app_meu_usuario_id()));

ALTER TABLE public.projetos_atividades ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS atividades_escopo_gestor ON public.projetos_atividades;
CREATE POLICY atividades_escopo_gestor ON public.projetos_atividades AS RESTRICTIVE FOR ALL TO authenticated
USING ((SELECT public.app_ve_tudo()) OR tarefa_id IN (SELECT public.app_tarefas_visiveis()));

-- Filhas da tarefa e da atividade: um ID conhecido não abre checklist, anexo, dependência
-- nem comentário de tarefa alheia. O nome da coluna da tarefa varia entre instalações.
DO $$ DECLARE r record; col_t text; tem_ativ boolean; expr text; BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('projetos_tarefas_checklists'), ('projetos_tarefas_anexos'), ('projetos_tarefas_dependencias'),
      ('projetos_tarefas_comentarios'), ('projetos_atividades_dependencias')) AS x(tabela) LOOP
    IF to_regclass('public.' || r.tabela) IS NULL THEN CONTINUE; END IF;
    SELECT column_name INTO col_t FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = r.tabela AND udt_name = 'uuid'
       AND column_name IN ('tarefa_id', 'projetos_tarefas_id', 'projeto_tarefa_id')
     ORDER BY array_position(ARRAY['tarefa_id', 'projetos_tarefas_id', 'projeto_tarefa_id'], column_name::text) LIMIT 1;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = r.tabela
                      AND column_name = 'atividade_id' AND udt_name = 'uuid') INTO tem_ativ;
    expr := concat_ws(' OR ',
      CASE WHEN col_t IS NOT NULL THEN format('%I IN (SELECT public.app_tarefas_visiveis())', col_t) END,
      CASE WHEN tem_ativ THEN 'atividade_id IN (SELECT public.app_atividades_visiveis())' END);
    IF expr = '' THEN CONTINUE; END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tabela);
    EXECUTE format('DROP POLICY IF EXISTS tarefa_pai_escopo_gestor ON public.%I', r.tabela);
    EXECUTE format('CREATE POLICY tarefa_pai_escopo_gestor ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
                    USING ((SELECT public.app_ve_tudo()) OR %s)', r.tabela, expr);
  END LOOP;
END $$;

-- 5) Lista da tela de Projetos (DEFINER): mesma regra, antes de devolver as linhas.
DROP FUNCTION IF EXISTS public.fn_projetos_tarefas_lista(boolean, int, uuid, uuid);
CREATE OR REPLACE FUNCTION public.fn_projetos_tarefas_lista(
  p_incluir_concluidas boolean DEFAULT false, p_dias int DEFAULT 15, p_tarefa_id uuid DEFAULT NULL, p_empresa_id uuid DEFAULT NULL)
RETURNS SETOF public.projetos_tarefas
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id);
        v_tudo boolean := public.app_ve_tudo();
BEGIN
  IF v IS NULL THEN RETURN; END IF;
  RETURN QUERY
  SELECT t.* FROM public.projetos_tarefas t
  LEFT JOIN public.projetos_status s ON s.id = t.status_id
  WHERE t.empresa_id = v
    AND (v_tudo OR t.id IN (SELECT public.app_tarefas_visiveis()))
    AND (
      p_incluir_concluidas
      OR t.id = p_tarefa_id
      OR COALESCE(s.tipo, '') <> 'concluido'
      OR COALESCE(t.status_alterado_em, now()) >= now() - make_interval(days => GREATEST(p_dias, 0))
    )
  ORDER BY t.ordem NULLS LAST, t.id;
END $$;
REVOKE ALL ON FUNCTION public.fn_projetos_tarefas_lista(boolean, int, uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_projetos_tarefas_lista(boolean, int, uuid, uuid) TO authenticated;

-- 6) Link do cliente: projeto e tarefas pelo token, para o link abrir igual para
--    qualquer pessoa — inclusive um colaborador logado que não participa do projeto.
CREATE OR REPLACE FUNCTION public.compartilhado_projeto(p_token text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH p AS (SELECT * FROM public.projetos
              WHERE coalesce(p_token, '') <> '' AND token_compartilhamento::text = p_token LIMIT 1)
  SELECT jsonb_build_object(
    'projeto', to_jsonb(p),
    'tarefas', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.ordem NULLS LAST, t.id)
                           FROM public.projetos_tarefas t WHERE t.projeto_id = p.id), '[]'::jsonb))
  FROM p;
$$;
REVOKE ALL ON FUNCTION public.compartilhado_projeto(text) FROM public;
GRANT EXECUTE ON FUNCTION public.compartilhado_projeto(text) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Conferência: quantas tarefas hoje estão sem responsável (só a gestão vê) por empresa.
SELECT e.nome AS empresa, count(*) AS tarefas_sem_responsavel
  FROM public.projetos_tarefas t LEFT JOIN public.empresas e ON e.id = t.empresa_id
 WHERE cardinality(t.responsaveis) = 0 AND t.criado_por IS NULL
 GROUP BY e.nome ORDER BY 2 DESC;
