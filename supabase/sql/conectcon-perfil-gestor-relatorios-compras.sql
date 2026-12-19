-- =====================================================================
-- ConectCon HUB — Perfil gestor em Relatórios Comerciais e em Cotações & Compras
-- Rode inteiro no SQL Editor, DEPOIS de conectcon-perfil-gestor.sql.
-- Idempotente: pode rodar mais de uma vez. Não apaga nem altera registros.
--
-- Usa a mesma chave do Perfil de Acesso (perfil.is_gestor). Master sempre vê tudo.
--
-- RELATÓRIOS COMERCIAIS
--   As Ofertas e comissões já são filtradas no banco (conectcon-perfil-gestor.sql):
--   quem não é gestor só recebe as próprias no Painel Comercial e na DRE de Ofertas.
--   Este script fecha o que faltava: só a gestão altera
--     * a meta mensal de um vendedor (usuarios.meta_mensal);
--     * a chance de fechar de cada etapa do funil (kanban_etapas.probabilidade).
--   Os demais campos dessas tabelas continuam com as permissões de hoje.
--
-- COTAÇÕES & COMPRAS
--   Todos da empresa continuam vendo as cotações (técnico, comprador e aprovador
--   trabalham na mesma cotação). Quem aprova continua sendo quem está nomeado na alçada.
--   Só a gestão cria, altera ou apaga as regras de aprovação (compras_workflow_config).
--
-- Automações do servidor (sem usuário logado) não são afetadas.
-- =====================================================================
BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.app_ve_tudo()') IS NULL THEN
    RAISE EXCEPTION 'Rode antes o script conectcon-perfil-gestor.sql.';
  END IF;
END $$;

COMMENT ON COLUMN public.perfil.is_gestor IS
  'Perfil gestor: vê os registros de toda a equipe (Ofertas, comissões, reembolsos, atendimentos, projetos), abre os relatórios da empresa inteira, define metas e regras de aprovação. Desligado = só os próprios.';

-- ---------------------------------------------------------------------
-- Metas e probabilidades do funil: só a gestão altera.
-- Lê o campo por JSON para não depender de a coluna já existir (atendeai-crm-metas.sql).
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gestor_campo_protegido()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_campo text := TG_ARGV[0];
BEGIN
  IF (to_jsonb(NEW) -> v_campo) IS NOT DISTINCT FROM (to_jsonb(OLD) -> v_campo) THEN RETURN NEW; END IF;
  IF public.app_ve_tudo() THEN RETURN NEW; END IF;
  RAISE EXCEPTION '%', TG_ARGV[1] USING ERRCODE = '42501';
END $$;

DROP TRIGGER IF EXISTS trg_usuarios_meta_gestor ON public.usuarios;
CREATE TRIGGER trg_usuarios_meta_gestor BEFORE UPDATE ON public.usuarios
  FOR EACH ROW EXECUTE FUNCTION public.gestor_campo_protegido('meta_mensal', 'Somente um perfil de gestão pode alterar a meta de vendas.');

DO $$
BEGIN
  IF to_regclass('public.kanban_etapas') IS NULL THEN RETURN; END IF;
  DROP TRIGGER IF EXISTS trg_etapas_probabilidade_gestor ON public.kanban_etapas;
  CREATE TRIGGER trg_etapas_probabilidade_gestor BEFORE UPDATE ON public.kanban_etapas
    FOR EACH ROW EXECUTE FUNCTION public.gestor_campo_protegido('probabilidade', 'Somente um perfil de gestão pode alterar a probabilidade das etapas.');
END $$;

-- ---------------------------------------------------------------------
-- Regras de aprovação de compras: todos leem (a cotação calcula com elas), só a gestão altera.
-- Políticas restritivas somam-se (AND) às atuais; a leitura não muda.
-- ---------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.compras_workflow_config') IS NULL THEN RETURN; END IF;
  DROP POLICY IF EXISTS compras_wf_gestor_ins ON public.compras_workflow_config;
  DROP POLICY IF EXISTS compras_wf_gestor_upd ON public.compras_workflow_config;
  DROP POLICY IF EXISTS compras_wf_gestor_del ON public.compras_workflow_config;
  CREATE POLICY compras_wf_gestor_ins ON public.compras_workflow_config AS RESTRICTIVE FOR INSERT TO authenticated
    WITH CHECK ((SELECT public.app_ve_tudo()));
  CREATE POLICY compras_wf_gestor_upd ON public.compras_workflow_config AS RESTRICTIVE FOR UPDATE TO authenticated
    USING ((SELECT public.app_ve_tudo())) WITH CHECK ((SELECT public.app_ve_tudo()));
  CREATE POLICY compras_wf_gestor_del ON public.compras_workflow_config AS RESTRICTIVE FOR DELETE TO authenticated
    USING ((SELECT public.app_ve_tudo()));
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Conferência: perfis que deixam de alterar metas e regras de aprovação.
SELECT p.descricao AS perfil, p.is_gestor AS gestor,
       (SELECT count(*) FROM public.usuarios u WHERE u.perfil_id = p.id) AS usuarios
  FROM public.perfil p
 WHERE coalesce(p.ordem, 1) > 0
 ORDER BY p.is_gestor DESC, p.descricao;
