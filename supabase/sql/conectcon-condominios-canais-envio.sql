-- ConectCon — Canais de envio do condomínio (e-mail e WhatsApp próprios, com herança da empresa acima)
-- e link de criar/trocar senha enviado pela gestão (WhatsApp ou e-mail).
--
-- O condomínio é uma linha de public.empresas: o e-mail fica nas mesmas tabelas da empresa
-- (empresas_email_canais / empresas_email_config) e o WhatsApp em empresas_instancias.
-- Em branco, vale a ordem: condomínio → administradora → matriz do cadastro → empresa que cadastrou.
--
-- Requer: atendeai-email-empresa.sql, atendeai-email-canais.sql,
--         conectcon-condominios-atendimentos.sql (cond_atend_eh_gestor) e
--         atendeai-condominios-unidades-completo.sql (cond_pode_gerir_usuario).
-- Rode no SQL Editor. Pode rodar mais de uma vez sem duplicar nada.
BEGIN;

-- 1) Quem pode configurar o e-mail de uma empresa/condomínio ----------------------------------
-- Master, gestão do condomínio (síndico/subsíndico por vínculo ou equipe com permissão) ou a
-- equipe da própria empresa. Morador nunca: ele tem empresa_id = condomínio só para o portal.
CREATE OR REPLACE FUNCTION public.canal_envio_pode_gerir(p_empresa uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(public.app_is_master(), false)
      OR COALESCE(public.cond_atend_eh_gestor(p_empresa), false)
      OR (p_empresa::text = public.app_usuario_empresa_id()::text
          AND NOT EXISTS (
            SELECT 1 FROM public.usuarios u
             WHERE (u.id = auth.uid() OR lower(u.email) = lower(auth.jwt() ->> 'email'))
               AND to_jsonb(u) ->> 'tipo_acesso' = 'morador'))
$$;
REVOKE ALL ON FUNCTION public.canal_envio_pode_gerir(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.canal_envio_pode_gerir(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS empresas_email_config_acesso ON public.empresas_email_config;
CREATE POLICY empresas_email_config_acesso ON public.empresas_email_config FOR ALL TO authenticated
  USING (public.canal_envio_pode_gerir(empresa_id)) WITH CHECK (public.canal_envio_pode_gerir(empresa_id));

DROP POLICY IF EXISTS empresas_email_canais_acesso ON public.empresas_email_canais;
CREATE POLICY empresas_email_canais_acesso ON public.empresas_email_canais FOR ALL TO authenticated
  USING (public.canal_envio_pode_gerir(empresa_id)) WITH CHECK (public.canal_envio_pode_gerir(empresa_id));

-- Senhas: mesmas funções de antes, agora com a mesma regra de quem pode configurar.
CREATE OR REPLACE FUNCTION public.empresa_email_salvar_senha(p_empresa_id uuid, p_senha text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.canal_envio_pode_gerir(p_empresa_id) THEN RAISE EXCEPTION 'Sem permissão para esta empresa'; END IF;
  IF NULLIF(p_senha,'') IS NULL THEN RETURN; END IF;
  INSERT INTO public.empresas_email_segredos AS s (empresa_id, smtp_senha) VALUES (p_empresa_id, p_senha)
  ON CONFLICT (empresa_id) DO UPDATE SET smtp_senha = EXCLUDED.smtp_senha, atualizado_em = now();
END $$;

CREATE OR REPLACE FUNCTION public.empresa_email_tem_senha(p_empresa_id uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT public.canal_envio_pode_gerir(p_empresa_id)
     AND EXISTS (SELECT 1 FROM public.empresas_email_segredos WHERE empresa_id = p_empresa_id AND smtp_senha IS NOT NULL)
$$;

CREATE OR REPLACE FUNCTION public.email_canal_salvar_senha(p_canal_id uuid, p_senha text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_emp uuid;
BEGIN
  SELECT empresa_id INTO v_emp FROM public.empresas_email_canais WHERE id = p_canal_id;
  IF v_emp IS NULL OR NOT public.canal_envio_pode_gerir(v_emp) THEN RAISE EXCEPTION 'Sem permissão para este canal'; END IF;
  IF NULLIF(p_senha,'') IS NULL THEN RETURN; END IF;
  INSERT INTO public.empresas_email_canais_segredos (canal_id, smtp_senha) VALUES (p_canal_id, p_senha)
  ON CONFLICT (canal_id) DO UPDATE SET smtp_senha = EXCLUDED.smtp_senha, atualizado_em = now();
END $$;

CREATE OR REPLACE FUNCTION public.email_canais_com_senha(p_empresa_id uuid)
RETURNS SETOF uuid LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT s.canal_id FROM public.empresas_email_canais_segredos s
  JOIN public.empresas_email_canais c ON c.id = s.canal_id
  WHERE c.empresa_id = p_empresa_id AND s.smtp_senha IS NOT NULL
    AND public.canal_envio_pode_gerir(p_empresa_id)
$$;
REVOKE ALL ON FUNCTION public.empresa_email_salvar_senha(uuid,text), public.empresa_email_tem_senha(uuid),
  public.email_canal_salvar_senha(uuid,text), public.email_canais_com_senha(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.empresa_email_salvar_senha(uuid,text), public.empresa_email_tem_senha(uuid),
  public.email_canal_salvar_senha(uuid,text), public.email_canais_com_senha(uuid) TO authenticated;

-- 2) O que cada empresa tem pronto para enviar --------------------------------------------------
-- Canal de e-mail utilizável: prefere a finalidade "sistema", depois o canal padrão. NULL = sem canal.
CREATE OR REPLACE FUNCTION public._canal_email_id(p_empresa uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id FROM public.empresas_email_canais c
   WHERE c.empresa_id = p_empresa AND c.ativo
     AND (c.email_modo = 'sistema'
          OR (NULLIF(c.smtp_host,'') IS NOT NULL AND NULLIF(c.smtp_usuario,'') IS NOT NULL
              AND EXISTS (SELECT 1 FROM public.empresas_email_canais_segredos s
                           WHERE s.canal_id = c.id AND NULLIF(s.smtp_senha,'') IS NOT NULL)))
   ORDER BY ('sistema' = ANY (c.finalidades)) DESC, c.padrao DESC, c.criado_em
   LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public._canal_tem_email(p_empresa uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public._canal_email_id(p_empresa) IS NOT NULL
      OR EXISTS (SELECT 1 FROM public.empresas_email_config c
                  WHERE c.empresa_id = p_empresa
                    AND (c.email_modo = 'sistema'
                         OR (NULLIF(c.smtp_host,'') IS NOT NULL AND NULLIF(c.smtp_usuario,'') IS NOT NULL
                             AND EXISTS (SELECT 1 FROM public.empresas_email_segredos s
                                          WHERE s.empresa_id = c.empresa_id AND NULLIF(s.smtp_senha,'') IS NOT NULL))))
$$;

-- WhatsApp conectado e ligado (o chat do site não envia WhatsApp).
CREATE OR REPLACE FUNCTION public._canal_tem_whatsapp(p_empresa uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.empresas_instancias i, LATERAL to_jsonb(i) j
     WHERE j ->> 'empresa_id' = p_empresa::text
       AND COALESCE(j ->> 'status', 'true') <> 'false' AND COALESCE(j ->> 'ativo', 'true') <> 'false'
       AND COALESCE(j ->> 'tipo', '') <> 'chat'
       AND NULLIF(j ->> 'instance_id', '') IS NOT NULL AND NULLIF(j ->> 'token', '') IS NOT NULL)
$$;

-- 3) Ordem de envio do condomínio ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cond_envio_cadeia(p_condominio uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE e jsonb; pc jsonb; fonte jsonb; ids uuid[] := ARRAY[p_condominio]; papeis text[] := ARRAY['condominio'];
  v uuid; k text; i int; r jsonb := '[]'::jsonb;
BEGIN
  SELECT to_jsonb(x) INTO e FROM public.empresas x WHERE x.id = p_condominio;
  IF e IS NULL THEN RETURN r; END IF;
  -- O vínculo atual com a administradora (Gestão & Terceiros, transferências) fica no cadastro de parceiros:
  -- ele vem primeiro; depois, as colunas da própria empresa. Mesma ordem dos avisos por WhatsApp da tela.
  IF to_regclass('public.parceiros') IS NOT NULL THEN
    EXECUTE 'SELECT to_jsonb(p) FROM public.parceiros p WHERE p.id = $1' INTO pc USING p_condominio;
  END IF;
  FOREACH fonte IN ARRAY ARRAY[COALESCE(pc, '{}'::jsonb), e] LOOP
    FOREACH k IN ARRAY ARRAY['administradora_id', 'parceiro_pai_id', 'empresa_id', 'empresa_pai_id'] LOOP
      BEGIN v := NULLIF(fonte ->> k, '')::uuid; EXCEPTION WHEN others THEN v := NULL; END;
      IF v IS NOT NULL AND NOT (v = ANY (ids)) AND EXISTS (SELECT 1 FROM public.empresas x WHERE x.id = v) THEN
        ids := ids || v;
        papeis := papeis || CASE k WHEN 'administradora_id' THEN 'administradora' ELSE 'empresa' END;
      END IF;
    END LOOP;
  END LOOP;
  FOR i IN 1 .. array_length(ids, 1) LOOP
    r := r || jsonb_build_array(jsonb_build_object(
      'id', ids[i], 'papel', papeis[i],
      'nome', (SELECT COALESCE(NULLIF(to_jsonb(x) ->> 'titulo', ''), NULLIF(to_jsonb(x) ->> 'nome_fantasia', ''), to_jsonb(x) ->> 'nome')
                 FROM public.empresas x WHERE x.id = ids[i]),
      'tem_email', public._canal_tem_email(ids[i]),
      'email_canal_id', public._canal_email_id(ids[i]),
      'tem_whatsapp', public._canal_tem_whatsapp(ids[i])));
  END LOOP;
  RETURN r;
END $$;
-- Só o motor de envios (service_role) chama a versão sem verificação de acesso.
REVOKE ALL ON FUNCTION public._canal_email_id(uuid), public._canal_tem_email(uuid), public._canal_tem_whatsapp(uuid),
  public.cond_envio_cadeia(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cond_envio_cadeia(uuid) TO service_role;

-- Tela Meu Condomínio → Canais de envio: mostra de quem é o e-mail e o WhatsApp em uso.
CREATE OR REPLACE FUNCTION public.cond_canais_envio(p_condominio uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Não autenticado'; END IF;
  IF NOT public.canal_envio_pode_gerir(p_condominio) THEN RAISE EXCEPTION 'Sem permissão para este condomínio'; END IF;
  RETURN (SELECT COALESCE(jsonb_agg(x - 'email_canal_id' ORDER BY ord), '[]'::jsonb)
            FROM jsonb_array_elements(public.cond_envio_cadeia(p_condominio)) WITH ORDINALITY AS t(x, ord));
END $$;
REVOKE ALL ON FUNCTION public.cond_canais_envio(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cond_canais_envio(uuid) TO authenticated;

-- 4) Link de criar/trocar senha enviado pela gestão ---------------------------------------------
-- Devolve o contato SALVO da pessoa: o motor nunca aceita telefone ou e-mail vindos do navegador.
CREATE OR REPLACE FUNCTION public.cond_link_acesso_contexto(p_usuario uuid, p_condominio uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE u jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Não autenticado'; END IF;
  -- Só a gestão do condomínio (Master, síndico/subsíndico ou equipe): morador nunca dispara link de vizinho.
  IF NOT (COALESCE(public.app_is_master(), false) OR COALESCE(public.cond_atend_eh_gestor(p_condominio), false)) THEN
    RAISE EXCEPTION 'Sem permissão para este condomínio';
  END IF;
  IF NOT public.cond_pode_gerir_usuario(p_usuario) THEN RAISE EXCEPTION 'Sem permissão para este morador'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cond_unidades_vinculos v
                   JOIN public.cond_unidades un ON un.id = v.cond_unidade_id
                  WHERE v.usuario_id = p_usuario AND un.condominio_id = p_condominio) THEN
    RAISE EXCEPTION 'Esta pessoa não está vinculada a uma unidade deste condomínio';
  END IF;
  SELECT to_jsonb(x) INTO u FROM public.usuarios x WHERE x.id = p_usuario;
  IF u IS NULL THEN RAISE EXCEPTION 'Pessoa não encontrada'; END IF;
  -- Mesma regra do revogar acesso: logins administrativos não são geridos pela unidade.
  IF NOT COALESCE(public.app_is_master(), false) AND COALESCE(u ->> 'tipo_acesso', 'backoffice') = 'backoffice' THEN
    RAISE EXCEPTION 'Usuários administrativos trocam a senha pela tela de login ou em Usuários';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users a WHERE a.id = p_usuario) THEN
    RAISE EXCEPTION 'Libere o acesso desta pessoa antes de enviar o link';
  END IF;
  RETURN jsonb_build_object('nome', u ->> 'nome', 'email', lower(u ->> 'email'), 'celular', u ->> 'celular');
END $$;
REVOKE ALL ON FUNCTION public.cond_link_acesso_contexto(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cond_link_acesso_contexto(uuid, uuid) TO authenticated;

COMMIT;
NOTIFY pgrst, 'reload schema';
