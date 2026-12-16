-- =====================================================================
-- ConectCon HUB — Perfil gestor: quem vê as Ofertas de toda a equipe
-- Rode inteiro no SQL Editor. Idempotente: pode rodar mais de uma vez.
--
--   perfil.is_gestor = true   => vê as Ofertas de toda a empresa
--   perfil.is_gestor = false  => vê só as Ofertas em que é o vendedor ou que criou
--   Master (ordem 0)          => sempre vê tudo
--
-- Na primeira execução TODOS os perfis que já existem ficam como gestor:
-- ninguém perde visão. Depois, em Perfis de Acesso, desligue a chave dos perfis
-- que só devem ver o que é deles. Perfis novos nascem com a chave desligada.
--
-- A regra vale no banco para toda leitura das Ofertas (lista, Kanban, relatórios):
--   * política RESTRITIVA em orcamentos e orcamento_itens (soma-se às atuais);
--   * as procedures fn_orcamentos_lista / fn_orcamentos_itens aplicam o mesmo filtro.
-- Automações do servidor (webhooks, régua, captação de leads) não são afetadas.
-- Requer public.fin_rpc_empresa (conectcon-financeiro-procedures-seguranca.sql).
-- =====================================================================
BEGIN;

-- Quem já existe vira gestor (DEFAULT true na criação da coluna); perfil novo nasce desligado.
ALTER TABLE public.perfil ADD COLUMN IF NOT EXISTS is_gestor boolean NOT NULL DEFAULT true;
ALTER TABLE public.perfil ALTER COLUMN is_gestor SET DEFAULT false;
COMMENT ON COLUMN public.perfil.is_gestor IS 'Perfil gestor: vê os registros de toda a equipe (hoje: Ofertas). Desligado = só os próprios.';

-- Usuário logado: id no cadastro e se enxerga a equipe toda (Master ou perfil gestor).
CREATE OR REPLACE FUNCTION public.fn_meu_escopo()
RETURNS TABLE (usuario_id uuid, gestor boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.id, coalesce(p.ordem = 0 OR p.descricao ILIKE '%master%' OR p.is_gestor, false)
    FROM public.usuarios u
    LEFT JOIN public.perfil p ON p.id = u.perfil_id
   WHERE auth.uid() IS NOT NULL
     AND (u.id::text = auth.uid()::text
          OR to_jsonb(u) ->> 'auth_user_id' = auth.uid()::text
          OR lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')))
   ORDER BY (u.id::text = auth.uid()::text) DESC
   LIMIT 1;
$$;

-- Vê tudo: automação do servidor (sem usuário), Master ou perfil gestor.
CREATE OR REPLACE FUNCTION public.app_ve_tudo() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NULL OR coalesce((SELECT e.gestor FROM public.fn_meu_escopo() e), false);
$$;

-- Id do usuário logado no cadastro (usuarios.id).
CREATE OR REPLACE FUNCTION public.app_meu_usuario_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT e.usuario_id FROM public.fn_meu_escopo() e), auth.uid());
$$;

-- A Oferta é do usuário quando ele é o vendedor ou quem a criou.
CREATE OR REPLACE FUNCTION public.app_oferta_minha(o public.orcamentos, p_usuario uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT p_usuario IS NOT NULL
     AND p_usuario::text IN (o.usuario_id::text, to_jsonb(o) ->> 'criado_por', to_jsonb(o) ->> 'created_by');
$$;

-- Política restritiva: soma-se (AND) às políticas existentes, valendo para toda leitura direta.
-- Os subselects são avaliados uma vez por consulta, não por linha.
DROP POLICY IF EXISTS ofertas_escopo_usuario ON public.orcamentos;
CREATE POLICY ofertas_escopo_usuario ON public.orcamentos AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.app_ve_tudo()) OR public.app_oferta_minha(orcamentos, (SELECT public.app_meu_usuario_id())));

DROP POLICY IF EXISTS ofertas_itens_escopo_usuario ON public.orcamento_itens;
CREATE POLICY ofertas_itens_escopo_usuario ON public.orcamento_itens AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.app_ve_tudo())
         OR EXISTS (SELECT 1 FROM public.orcamentos o WHERE o.id = orcamento_itens.orcamento_id));

-- Lista do módulo Ofertas (mesmo texto de conectcon-procedures-listas.sql).
CREATE OR REPLACE FUNCTION public.fn_orcamentos_lista(p_empresa_id uuid DEFAULT NULL)
RETURNS SETOF public.orcamentos
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id);
        v_tudo boolean := public.app_ve_tudo();
        v_eu uuid := public.app_meu_usuario_id();
BEGIN
  IF v IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT o.* FROM public.orcamentos o
    WHERE o.empresa_id = v AND (v_tudo OR public.app_oferta_minha(o, v_eu))
    ORDER BY o.id;
END $$;

CREATE OR REPLACE FUNCTION public.fn_orcamentos_itens(p_empresa_id uuid DEFAULT NULL)
RETURNS SETOF public.orcamento_itens
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id);
        v_tudo boolean := public.app_ve_tudo();
        v_eu uuid := public.app_meu_usuario_id();
BEGIN
  IF v IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT i.* FROM public.orcamento_itens i
    WHERE i.orcamento_id IN (SELECT o.id FROM public.orcamentos o
                              WHERE o.empresa_id = v AND (v_tudo OR public.app_oferta_minha(o, v_eu)))
    ORDER BY i.id;
END $$;

-- Cópias de perfil (importar padrões, usuário novo) levam a marcação de gestor do modelo.
DO $$
BEGIN
  IF to_regprocedure('public._perfis_copiar_menu(uuid,uuid)') IS NULL THEN RETURN; END IF;
  EXECUTE $f$
  CREATE OR REPLACE FUNCTION public._perfis_clonar(p_origem uuid, p_empresa uuid) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $c$
  DECLARE o public.perfil%ROWTYPE; v_id uuid;
  BEGIN
    SELECT * INTO o FROM public.perfil WHERE id = p_origem;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT id INTO v_id FROM public.perfil
     WHERE empresa_id IS NOT DISTINCT FROM p_empresa AND id <> p_origem
       AND coalesce(ordem, 1) > 0
       AND lower(btrim(descricao)) = lower(btrim(o.descricao))
     ORDER BY ordem LIMIT 1;
    IF v_id IS NOT NULL THEN RETURN v_id; END IF;
    INSERT INTO public.perfil (descricao, ordem, status, vertical, empresa_id, is_gestor)
    VALUES (o.descricao, o.ordem, coalesce(o.status, true),
            public._perfis_vertical(o.ordem::integer, o.vertical, o.descricao), p_empresa, coalesce(o.is_gestor, false))
    RETURNING id INTO v_id;
    PERFORM public._perfis_copiar_menu(p_origem, v_id);
    RETURN v_id;
  END $c$;
  $f$;
  REVOKE ALL ON FUNCTION public._perfis_clonar(uuid, uuid) FROM public, anon, authenticated;
END $$;

REVOKE ALL ON FUNCTION public.fn_meu_escopo(), public.app_ve_tudo(), public.app_meu_usuario_id(),
  public.app_oferta_minha(public.orcamentos, uuid),
  public.fn_orcamentos_lista(uuid), public.fn_orcamentos_itens(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_meu_escopo(), public.app_ve_tudo(), public.app_meu_usuario_id(),
  public.app_oferta_minha(public.orcamentos, uuid),
  public.fn_orcamentos_lista(uuid), public.fn_orcamentos_itens(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Conferência: perfis e quem é gestor.
SELECT coalesce(e.nome, CASE WHEN p.ordem = 0 THEN 'MASTER' ELSE 'MODELO DO SISTEMA' END) AS dono,
       p.descricao, p.ordem, p.is_gestor,
       (SELECT count(*) FROM public.usuarios u WHERE u.perfil_id = p.id) AS usuarios
  FROM public.perfil p LEFT JOIN public.empresas e ON e.id = p.empresa_id
 ORDER BY (p.empresa_id IS NULL), e.nome, p.ordem, p.descricao;
