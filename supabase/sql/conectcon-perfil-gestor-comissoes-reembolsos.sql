-- =====================================================================
-- ConectCon HUB — Perfil gestor em Comissões e Reembolsos
-- Rode inteiro no SQL Editor, DEPOIS de conectcon-perfil-gestor.sql.
-- Idempotente: pode rodar mais de uma vez. Não apaga nem altera registros.
--
-- Usa a mesma chave do Perfil de Acesso (perfil.is_gestor). Master sempre vê tudo.
--
-- COMISSÕES
--   gestor      => vê e paga as comissões de toda a empresa e altera a configuração
--   não gestor  => vê as comissões em que é o beneficiário e as das Ofertas que são
--                  dele (as mesmas que já aparecem na memória de cálculo da Oferta);
--                  não registra pagamento nem altera papéis/percentuais
--
-- REEMBOLSOS
--   gestor      => vê os reembolsos de toda a equipe, aprova e reprova
--   não gestor  => vê, lança e edita só os próprios; não aprova nem reprova
--
-- Automações do servidor (WhatsApp, webhooks) não são afetadas.
-- A aprovação continua na fn_reembolso_aprovar: a trava nova é um gatilho na tabela,
-- então vale para qualquer caminho, sem duplicar a regra de parcelas.
-- =====================================================================
BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.fn_meu_escopo()') IS NULL THEN
    RAISE EXCEPTION 'Rode antes o script conectcon-perfil-gestor.sql.';
  END IF;
END $$;

COMMENT ON COLUMN public.perfil.is_gestor IS
  'Perfil gestor: vê os registros de toda a equipe (Ofertas, comissões, reembolsos) e aprova reembolsos. Desligado = só os próprios.';

-- ---------------------------------------------------------------------
-- COMISSÕES
-- ---------------------------------------------------------------------
-- Leitura. O EXISTS respeita a regra das Ofertas: quem não é gestor só enxerga as Ofertas dele.
DROP POLICY IF EXISTS comissoes_escopo_usuario ON public.orcamento_comissoes;
CREATE POLICY comissoes_escopo_usuario ON public.orcamento_comissoes AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.app_ve_tudo())
         OR beneficiario_id = (SELECT public.app_meu_usuario_id())
         OR EXISTS (SELECT 1 FROM public.orcamentos o WHERE o.id = orcamento_comissoes.orcamento_id));

-- Registrar pagamento (único UPDATE desta tabela) é do gestor.
DROP POLICY IF EXISTS comissoes_pagar_gestor ON public.orcamento_comissoes;
CREATE POLICY comissoes_pagar_gestor ON public.orcamento_comissoes AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.app_ve_tudo())) WITH CHECK ((SELECT public.app_ve_tudo()));

-- Papéis e percentuais: todos leem (a Oferta calcula com eles), só o gestor altera.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['comissao_papeis', 'comissao_parametros'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %1$s_gestor_ins ON public.%1$s', t);
    EXECUTE format('DROP POLICY IF EXISTS %1$s_gestor_upd ON public.%1$s', t);
    EXECUTE format('DROP POLICY IF EXISTS %1$s_gestor_del ON public.%1$s', t);
    EXECUTE format('CREATE POLICY %1$s_gestor_ins ON public.%1$s AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.app_ve_tudo()))', t);
    EXECUTE format('CREATE POLICY %1$s_gestor_upd ON public.%1$s AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.app_ve_tudo())) WITH CHECK ((SELECT public.app_ve_tudo()))', t);
    EXECUTE format('CREATE POLICY %1$s_gestor_del ON public.%1$s AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.app_ve_tudo()))', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- REEMBOLSOS
-- ---------------------------------------------------------------------
DROP POLICY IF EXISTS reembolsos_escopo_usuario ON public.despesas_lancamentos;
CREATE POLICY reembolsos_escopo_usuario ON public.despesas_lancamentos AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.app_ve_tudo()) OR usuario_id = (SELECT public.app_meu_usuario_id()));

-- Só o gestor muda a situação (aprovar, reprovar, reabrir) ou lança algo já analisado.
CREATE OR REPLACE FUNCTION public.reembolso_escopo_gestor()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF public.app_ve_tudo() THEN RETURN NEW; END IF;
  IF (TG_OP = 'INSERT' AND coalesce(NEW.status, 'pendente') <> 'pendente')
     OR (TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status) THEN
    RAISE EXCEPTION 'Somente um perfil de gestão pode aprovar ou reprovar reembolsos.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS reembolso_escopo_gestor ON public.despesas_lancamentos;
CREATE TRIGGER reembolso_escopo_gestor BEFORE INSERT OR UPDATE ON public.despesas_lancamentos
FOR EACH ROW EXECUTE FUNCTION public.reembolso_escopo_gestor();

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Conferência: as travas instaladas.
SELECT c.relname AS tabela, p.polname AS regra
  FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
 WHERE p.polname IN ('comissoes_escopo_usuario', 'comissoes_pagar_gestor', 'reembolsos_escopo_usuario')
    OR p.polname LIKE 'comissao\_%\_gestor\_%'
 ORDER BY 1, 2;
