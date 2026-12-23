-- Dados fiscais com IA: executar inteiro no banco próprio antes de publicar.
-- Não cria tabelas nem altera campos existentes durante a instalação.
BEGIN;
CREATE OR REPLACE FUNCTION public.fn_item_fiscal_ia_autorizar(p_empresa uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE v_perfil uuid;
BEGIN
 IF auth.uid() IS NULL OR p_empresa IS NULL THEN RAISE EXCEPTION 'Entre no sistema e escolha uma empresa.' USING ERRCODE='42501'; END IF;
 IF public.app_is_master() THEN RETURN true; END IF;
 IF p_empresa IS DISTINCT FROM public.app_usuario_empresa_id() THEN RAISE EXCEPTION 'Empresa não autorizada.' USING ERRCODE='42501'; END IF;
 SELECT u.perfil_id INTO v_perfil FROM public.usuarios u WHERE u.id=public.app_meu_usuario_id();
 IF NOT EXISTS(SELECT 1 FROM public.vw_menu_usuario_perfil m WHERE m.perfil_id=v_perfil AND m.path='/itens' AND coalesce(m.can_read,false) AND (coalesce(m.can_update,false) OR coalesce(m.can_create,false))) THEN
 RAISE EXCEPTION 'Sem permissão para classificar itens.' USING ERRCODE='42501'; END IF;
 RETURN true;
END $$;
CREATE OR REPLACE FUNCTION public.fn_item_fiscal_ia_salvar(p_empresa uuid,p_item uuid,p_campos jsonb,p_preservar boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE v_atual jsonb; v_mud jsonb:='{}'; k text; val text; v_perfil uuid;
BEGIN
 PERFORM public.fn_item_fiscal_ia_autorizar(p_empresa);
 IF NOT public.app_is_master() THEN
 SELECT u.perfil_id INTO v_perfil FROM public.usuarios u WHERE u.id=public.app_meu_usuario_id();
 IF NOT EXISTS(SELECT 1 FROM public.vw_menu_usuario_perfil m WHERE m.perfil_id=v_perfil AND m.path='/itens' AND coalesce(m.can_update,false)) THEN RAISE EXCEPTION 'Sem permissão de edição.' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT to_jsonb(i) INTO v_atual FROM public.itens i WHERE i.id=p_item AND i.empresa_id=p_empresa FOR UPDATE;
 IF v_atual IS NULL THEN RAISE EXCEPTION 'Item indisponível nesta empresa.' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_campos) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Campos inválidos.'; END IF;
 FOR k,val IN SELECT key,value FROM jsonb_each_text(p_campos) LOOP
 IF k NOT IN ('ncm','cest','origem','cfop_padrao','csosn_cst','lc116') THEN RAISE EXCEPTION 'Campo fiscal não permitido.'; END IF;
 val:=btrim(val);
 IF coalesce(val,'')='' THEN CONTINUE; END IF;
 IF (k='ncm' AND val!~'^\d{8}$') OR (k='cest' AND val!~'^\d{7}$') OR (k='origem' AND val!~'^[0-8]$') OR (k='cfop_padrao' AND val!~'^[56]\d{3}$') OR (k='csosn_cst' AND val NOT IN ('00','02','10','15','20','30','40','41','50','51','53','60','61','70','90','101','102','103','201','202','203','300','400','500','900')) OR (k='lc116' AND val!~'^\d{1,2}\.\d{2}$') THEN RAISE EXCEPTION 'Código fiscal inválido: %',k; END IF;
 IF (coalesce(v_atual->>'tipo','') LIKE 'Serviço%' AND k<>'lc116') OR (coalesce(v_atual->>'tipo','') NOT LIKE 'Serviço%' AND k='lc116') THEN RAISE EXCEPTION 'Campo incompatível com o tipo do item.'; END IF;
 IF (coalesce(p_preservar,true) AND nullif(btrim(v_atual->>k),'') IS NOT NULL) OR v_atual->>k=val THEN CONTINUE; END IF;
 v_mud:=v_mud||jsonb_build_object(k,val);
 END LOOP;
 IF v_mud<>'{}' THEN
 UPDATE public.itens SET ncm=coalesce(v_mud->>'ncm',ncm),cest=coalesce(v_mud->>'cest',cest),origem=coalesce(v_mud->>'origem',origem),cfop_padrao=coalesce(v_mud->>'cfop_padrao',cfop_padrao),csosn_cst=coalesce(v_mud->>'csosn_cst',csosn_cst),lc116=coalesce(v_mud->>'lc116',lc116)
 WHERE id=p_item AND empresa_id=p_empresa;
 END IF;
 RETURN v_mud;
END $$;
REVOKE ALL ON FUNCTION public.fn_item_fiscal_ia_autorizar(uuid),public.fn_item_fiscal_ia_salvar(uuid,uuid,jsonb,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_item_fiscal_ia_autorizar(uuid),public.fn_item_fiscal_ia_salvar(uuid,uuid,jsonb,boolean) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
