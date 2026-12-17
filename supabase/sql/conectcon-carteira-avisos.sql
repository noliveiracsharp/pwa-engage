-- Carteira: avisos de novas demandas. Rode após conectcon-painel-carteira.sql.
-- Atualize cobranca-regua com v22. Não envia demandas antigas. Canais começam desligados.
-- pg_net e pg_cron já usados pela régua: o envio sai depois do commit, não depende do navegador.
BEGIN;
CREATE TABLE IF NOT EXISTS public.carteira_avisos_config (
 empresa_id uuid PRIMARY KEY REFERENCES public.empresas(id) ON DELETE CASCADE,
 whatsapp boolean NOT NULL DEFAULT false, email boolean NOT NULL DEFAULT false,
 todos boolean NOT NULL DEFAULT true, destinatarios uuid[] NOT NULL DEFAULT '{}'
);
GRANT ALL ON public.carteira_avisos_config TO service_role;
REVOKE ALL ON public.carteira_avisos_config FROM PUBLIC,anon,authenticated;
ALTER TABLE public.carteira_avisos_config ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public.carteira_avisos (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 demanda_id uuid NOT NULL REFERENCES public.carteira_demandas(id) ON DELETE CASCADE,
 empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
 usuario_id uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE CASCADE,
 canal text NOT NULL CHECK(canal IN ('whatsapp','email')),
 status text NOT NULL DEFAULT 'pendente' CHECK(status IN ('pendente','enviando','aceito','falhou','incerto','cancelado')),
 criado_em timestamptz NOT NULL DEFAULT now(), solicitado_em timestamptz, iniciado_em timestamptz, concluido_em timestamptz,
 tentativas integer NOT NULL DEFAULT 0, erro text, provedor_id text,
 UNIQUE(demanda_id,usuario_id,canal)
);
GRANT ALL ON public.carteira_avisos TO service_role;
REVOKE ALL ON public.carteira_avisos FROM PUBLIC,anon,authenticated;
ALTER TABLE public.carteira_avisos ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS carteira_avisos_demanda_idx ON public.carteira_avisos(demanda_id);
CREATE INDEX IF NOT EXISTS carteira_avisos_empresa_idx ON public.carteira_avisos(empresa_id,criado_em DESC);
CREATE INDEX IF NOT EXISTS carteira_avisos_usuario_idx ON public.carteira_avisos(usuario_id);
CREATE INDEX IF NOT EXISTS carteira_avisos_pendente_idx ON public.carteira_avisos(solicitado_em,criado_em) WHERE status='pendente';

-- Lista interna; nenhuma escolha do navegador pode incluir usuário de outra empresa.
CREATE OR REPLACE FUNCTION public._carteira_gestores(p_empresa uuid)
RETURNS TABLE(id uuid,nome text,email text,telefone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT u.id,u.nome,u.email,coalesce(nullif(to_jsonb(u)->>'whatsapp',''),nullif(to_jsonb(u)->>'celular',''),to_jsonb(u)->>'telefone','')
 FROM usuarios u JOIN perfil p ON p.id=u.perfil_id
 WHERE u.empresa_id=p_empresa AND coalesce(to_jsonb(u)->>'status','true')<>'false'
 AND (p.ordem=0 OR (coalesce((to_jsonb(p)->>'is_gestor')::boolean,false) AND EXISTS (
 SELECT 1 FROM menu m JOIN funcoes f ON f.id=m.funcoes_id
 WHERE m.perfil_id=p.id AND m.can_read IS TRUE AND f.path='/orcamentos')))
 ORDER BY lower(u.nome),u.id
$$;
CREATE OR REPLACE FUNCTION public.fn_carteira_avisos_config(p_empresa_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE u record; c record; g jsonb; e jsonb;
BEGIN
 SELECT x.usuario_id,x.empresa_id,x.master,x.gestor INTO u FROM _carteira_contexto(p_empresa_id) x;
 IF NOT (u.master OR u.gestor) THEN RAISE EXCEPTION 'Somente gestores podem configurar avisos.' USING ERRCODE='42501'; END IF;
 SELECT a.whatsapp,a.email,a.todos,a.destinatarios INTO c FROM carteira_avisos_config a WHERE a.empresa_id=u.empresa_id;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'nome',x.nome,'email',x.email,'telefone',x.telefone) ORDER BY lower(x.nome)),'[]'::jsonb) INTO g FROM _carteira_gestores(u.empresa_id) x;
 SELECT coalesce(jsonb_agg(jsonb_build_object('canal',x.canal,'status',x.status,'quantidade',x.n)),'[]'::jsonb) INTO e FROM
 (SELECT a.canal,a.status,count(*) n FROM carteira_avisos a WHERE a.empresa_id=u.empresa_id AND a.criado_em>=now()-interval '30 days' GROUP BY a.canal,a.status) x;
 RETURN jsonb_build_object('whatsapp',coalesce(c.whatsapp,false),'email',coalesce(c.email,false),'todos',coalesce(c.todos,true),'destinatarios',coalesce(c.destinatarios,'{}'::uuid[]),'gestores',g,'envios',e,'despacho_disponivel',to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NOT NULL,'recuperacao_disponivel',to_regclass('cron.job') IS NOT NULL);
END $$;
CREATE OR REPLACE FUNCTION public.fn_carteira_avisos_salvar(p_empresa_id uuid,p_whatsapp boolean,p_email boolean,p_todos boolean,p_destinatarios uuid[] DEFAULT '{}')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE u record; ids uuid[];
BEGIN
 SELECT x.usuario_id,x.empresa_id,x.master,x.gestor INTO u FROM _carteira_contexto(p_empresa_id) x;
 IF NOT (u.master OR u.gestor) THEN RAISE EXCEPTION 'Somente gestores podem configurar avisos.' USING ERRCODE='42501'; END IF;
 IF p_whatsapp IS NULL OR p_email IS NULL OR p_todos IS NULL THEN RAISE EXCEPTION 'Informe os canais e destinatários.'; END IF;
 SELECT coalesce(array_agg(DISTINCT x),'{}') INTO ids FROM unnest(coalesce(p_destinatarios,'{}')) x;
 IF EXISTS (SELECT 1 FROM unnest(ids) x WHERE x NOT IN (SELECT g.id FROM _carteira_gestores(u.empresa_id) g)) THEN RAISE EXCEPTION 'Destinatário não é gestor comercial desta empresa.' USING ERRCODE='42501'; END IF;
 IF (p_email OR p_whatsapp) AND NOT p_todos AND cardinality(ids)=0 THEN RAISE EXCEPTION 'Selecione ao menos um gestor comercial.'; END IF;
 INSERT INTO carteira_avisos_config(empresa_id,whatsapp,email,todos,destinatarios) VALUES(u.empresa_id,p_whatsapp,p_email,p_todos,ids)
 ON CONFLICT(empresa_id) DO UPDATE SET whatsapp=excluded.whatsapp,email=excluded.email,todos=excluded.todos,destinatarios=excluded.destinatarios;
END $$;

-- Repetições de despacho não repetem o envio: o motor precisa conquistar a reserva por token.
CREATE OR REPLACE FUNCTION public.carteira_avisos_despachar()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE a record;
BEGIN
 UPDATE carteira_avisos SET status='incerto',erro='Envio sem confirmação. Não reenviado automaticamente.',concluido_em=now()
 WHERE status='enviando' AND iniciado_em<now()-interval '10 minutes';
 IF to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL THEN RETURN; END IF;
 FOR a IN SELECT v.id,v.token FROM carteira_avisos v WHERE v.status='pendente' AND v.tentativas<3
 AND (v.solicitado_em IS NULL OR v.solicitado_em<now()-interval '2 minutes') ORDER BY v.solicitado_em NULLS FIRST,v.criado_em LIMIT 20 FOR UPDATE SKIP LOCKED LOOP
  BEGIN
   PERFORM net.http_post(url:='https://kvzxnubbdsbfqzcrrwmg.supabase.co/functions/v1/cobranca-regua',
    headers:='{"Content-Type":"application/json"}'::jsonb,body:=jsonb_build_object('acao','carteira_aviso','token',a.token),timeout_milliseconds:=20000);
   UPDATE carteira_avisos SET solicitado_em=now(),tentativas=tentativas+1 WHERE id=a.id;
  EXCEPTION WHEN OTHERS THEN
   UPDATE carteira_avisos SET solicitado_em=now(),tentativas=tentativas+1,erro='Não foi possível acionar o motor de avisos.' WHERE id=a.id;
  END;
 END LOOP;
 UPDATE carteira_avisos SET status='falhou',erro='Motor não confirmou a reserva após três chamadas. Confira a instalação.',concluido_em=now()
 WHERE status='pendente' AND tentativas>=3 AND solicitado_em<now()-interval '2 minutes';
END $$;
CREATE OR REPLACE FUNCTION public.carteira_demanda_avisar()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 INSERT INTO carteira_avisos(demanda_id,empresa_id,usuario_id,canal)
 SELECT NEW.id,NEW.fornecedor_id,g.id,k.canal FROM carteira_avisos_config c
 CROSS JOIN LATERAL _carteira_gestores(NEW.fornecedor_id) g
 CROSS JOIN (VALUES('whatsapp'),('email')) k(canal)
 WHERE c.empresa_id=NEW.fornecedor_id AND (c.todos OR g.id=ANY(c.destinatarios))
 AND ((k.canal='email' AND c.email) OR (k.canal='whatsapp' AND c.whatsapp))
 ON CONFLICT(demanda_id,usuario_id,canal) DO NOTHING;
 PERFORM carteira_avisos_despachar();
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS carteira_demanda_avisar ON public.carteira_demandas;
CREATE TRIGGER carteira_demanda_avisar AFTER INSERT ON public.carteira_demandas FOR EACH ROW EXECUTE FUNCTION public.carteira_demanda_avisar();

-- Chamadas somente service_role: token sozinho não expõe dados pela API do banco.
CREATE OR REPLACE FUNCTION public.carteira_aviso_reservar(p_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE a record; d record; c record; g record; e jsonb; cli text; solicitante text;
BEGIN
 SELECT v.id,v.demanda_id,v.empresa_id,v.usuario_id,v.canal,v.status INTO a FROM carteira_avisos v WHERE v.token=p_token FOR UPDATE;
 IF a.id IS NULL OR a.status<>'pendente' THEN RETURN NULL; END IF;
 SELECT x.whatsapp,x.email,x.todos,x.destinatarios INTO c FROM carteira_avisos_config x WHERE x.empresa_id=a.empresa_id;
 SELECT x.id,x.nome,x.email,x.telefone INTO g FROM _carteira_gestores(a.empresa_id) x WHERE x.id=a.usuario_id;
 SELECT x.cliente_id,x.item_id,x.observacao,x.solicitante_empresa_id,x.solicitado_por,x.descartada_em,x.created_at INTO d FROM carteira_demandas x WHERE x.id=a.demanda_id;
 IF g.id IS NULL OR d.descartada_em IS NOT NULL OR NOT coalesce(c.todos OR g.id=ANY(c.destinatarios),false)
 OR NOT coalesce(CASE WHEN a.canal='email' THEN c.email ELSE c.whatsapp END,false) THEN
  UPDATE carteira_avisos SET status='cancelado',concluido_em=now() WHERE id=a.id; RETURN NULL;
 END IF;
 SELECT to_jsonb(x) INTO e FROM empresas x WHERE x.id=a.empresa_id;
 SELECT coalesce(nullif(x.titulo,''),x.nome) INTO cli FROM empresas x WHERE x.id=d.cliente_id;
 SELECT concat_ws(' · ',x.nome,coalesce(nullif(y.titulo,''),y.nome)) INTO solicitante FROM usuarios x LEFT JOIN empresas y ON y.id=d.solicitante_empresa_id WHERE x.id=d.solicitado_por;
 UPDATE carteira_avisos SET status='enviando',iniciado_em=now(),erro=NULL WHERE id=a.id;
 RETURN jsonb_build_object('canal',a.canal,'empresa_id',a.empresa_id,'empresa',e,'nome',g.nome,
  'destino',CASE WHEN a.canal='email' THEN g.email ELSE g.telefone END,'cliente',cli,
  'servico',(SELECT i.descricao FROM itens i WHERE i.id=d.item_id),'observacao',d.observacao,'solicitante',solicitante,'criada_em',d.created_at);
END $$;
CREATE OR REPLACE FUNCTION public.carteira_aviso_finalizar(p_token uuid,p_status text,p_erro text DEFAULT NULL,p_provedor_id text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF p_status NOT IN ('aceito','falhou','incerto') THEN RAISE EXCEPTION 'Situação inválida.'; END IF;
 UPDATE carteira_avisos SET status=p_status,erro=left(p_erro,500),provedor_id=left(p_provedor_id,200),concluido_em=now() WHERE token=p_token AND status='enviando';
END $$;
REVOKE ALL ON FUNCTION public._carteira_gestores(uuid),public.carteira_demanda_avisar(),public.carteira_avisos_despachar(),public.carteira_aviso_reservar(uuid),public.carteira_aviso_finalizar(uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.carteira_avisos_despachar(),public.carteira_aviso_reservar(uuid),public.carteira_aviso_finalizar(uuid,text,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.fn_carteira_avisos_config(uuid),public.fn_carteira_avisos_salvar(uuid,boolean,boolean,boolean,uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_carteira_avisos_config(uuid),public.fn_carteira_avisos_salvar(uuid,boolean,boolean,boolean,uuid[]) TO authenticated,service_role;
-- Reaplicável e sem apagar outros agendamentos; em bases sem pg_cron o trigger continua acionando.
DO $$ BEGIN
 IF to_regclass('cron.job') IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM cron.job WHERE jobname='carteira-avisos') THEN
   PERFORM cron.schedule('carteira-avisos','* * * * *','select public.carteira_avisos_despachar()');
  END IF;
 END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
