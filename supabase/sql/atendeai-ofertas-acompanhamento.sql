-- Atende.ai — Régua de Ofertas e verificação WhatsApp
-- Execute após os scripts de segurança v3, proposta digital e régua de cobrança.
-- Atualize também a função cobranca-regua com o arquivo v2 entregue.
BEGIN;
CREATE OR REPLACE FUNCTION public.acompanhamento_pode(p_path text,p_op text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS (
 SELECT 1 FROM usuarios u JOIN menu m ON m.perfil_id=u.perfil_id
 JOIN funcoes f ON f.id::text=coalesce(to_jsonb(m)->>'funcoes_id',to_jsonb(m)->>'funcao_id')
 WHERE (u.id=auth.uid() OR lower(u.email)=lower(auth.jwt()->>'email')) AND coalesce(m.status,false)
 AND f.path=p_path AND CASE p_op WHEN 'read' THEN coalesce(m.can_read,false)
 WHEN 'update' THEN coalesce(m.can_update,false) WHEN 'create' THEN coalesce(m.can_create,false) ELSE false END);
$$;
REVOKE ALL ON FUNCTION public.acompanhamento_pode(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.acompanhamento_pode(text,text) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.acompanhamento_empresa() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT empresa_id FROM usuarios WHERE auth.uid() IS NOT NULL AND (id=auth.uid() OR lower(email)=lower(auth.jwt()->>'email')) LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.acompanhamento_empresa() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.acompanhamento_empresa() TO authenticated;
ALTER TABLE public.orcamentos ADD COLUMN IF NOT EXISTS acompanhamento_enviado_em timestamptz;
ALTER TABLE public.parceiros ADD COLUMN IF NOT EXISTS oferta_canais text CHECK(oferta_canais IN ('whatsapp','email','ambos','nenhum'));
CREATE TABLE IF NOT EXISTS public.oferta_regua (
 empresa_id uuid PRIMARY KEY REFERENCES public.empresas(id), ativo boolean NOT NULL DEFAULT false,
 hora_disparo int NOT NULL DEFAULT 9 CHECK(hora_disparo BETWEEN 0 AND 23),
 dias_semana int[] NOT NULL DEFAULT ARRAY[1,2,3,4,5], situacoes text[] NOT NULL DEFAULT ARRAY['Em andamento'],
 etapas jsonb NOT NULL DEFAULT '[{"id": "retorno", "ativo": true, "referencia": "envio", "dias": 2, "canais": ["whatsapp", "email"], "whatsapp": "Olá, {cliente}! Aqui é da {empresa}. Você conseguiu conferir a Oferta {numero}? Estamos à disposição para esclarecer suas dúvidas.\n{link}", "assunto": "{empresa} — vamos conversar sobre a Oferta {numero}?", "mensagem": "Você conseguiu conferir nossa Oferta {numero}? Estamos à disposição para esclarecer suas dúvidas e ajudar nos próximos passos."}, {"id": "lembrete", "ativo": true, "referencia": "envio", "dias": 5, "canais": ["email"], "whatsapp": "Olá, {cliente}! Podemos ajudar com a Oferta {numero}? Confira os detalhes: {link}", "assunto": "{empresa} — acompanhamento da Oferta {numero}", "mensagem": "Gostaríamos de saber se podemos ajudar na análise da Oferta {numero}. Se precisar ajustar algum detalhe, fale com nossa equipe."}, {"id": "validade", "ativo": true, "referencia": "validade", "dias": -2, "canais": ["whatsapp", "email"], "whatsapp": "Olá, {cliente}! A Oferta {numero} da {empresa} é válida até {validade}. Confira os detalhes e fale conosco: {link}", "assunto": "{empresa} — Oferta {numero} válida até {validade}", "mensagem": "Sua Oferta {numero} é válida até {validade}. Confira os detalhes e entre em contato se precisar de ajuda para concluir."}]'::jsonb, atualizado_em timestamptz NOT NULL DEFAULT now());
GRANT SELECT,INSERT,UPDATE ON public.oferta_regua TO authenticated;
GRANT ALL ON public.oferta_regua TO service_role;
ALTER TABLE public.oferta_regua ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS oferta_regua_ler ON public.oferta_regua;
CREATE POLICY oferta_regua_ler ON public.oferta_regua FOR SELECT TO authenticated USING(empresa_id=public.acompanhamento_empresa() AND public.acompanhamento_pode('/orcamentos','read'));
DROP POLICY IF EXISTS oferta_regua_inserir ON public.oferta_regua;
CREATE POLICY oferta_regua_inserir ON public.oferta_regua FOR INSERT TO authenticated WITH CHECK(empresa_id=public.acompanhamento_empresa() AND public.acompanhamento_pode('/orcamentos','update'));
DROP POLICY IF EXISTS oferta_regua_alterar ON public.oferta_regua;
CREATE POLICY oferta_regua_alterar ON public.oferta_regua FOR UPDATE TO authenticated USING(empresa_id=public.acompanhamento_empresa() AND public.acompanhamento_pode('/orcamentos','update')) WITH CHECK(empresa_id=public.acompanhamento_empresa());
CREATE TABLE IF NOT EXISTS public.whatsapp_verificacoes (
 empresa_id uuid NOT NULL REFERENCES public.empresas(id), telefone text NOT NULL CHECK(telefone ~ '^[0-9]{8,15}$'),
 possui boolean NOT NULL, verificado_em timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(empresa_id,telefone));
GRANT SELECT ON public.whatsapp_verificacoes TO authenticated;
GRANT ALL ON public.whatsapp_verificacoes TO service_role;
ALTER TABLE public.whatsapp_verificacoes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS whatsapp_verificacoes_ler ON public.whatsapp_verificacoes;
CREATE POLICY whatsapp_verificacoes_ler ON public.whatsapp_verificacoes FOR SELECT TO authenticated USING(empresa_id=public.acompanhamento_empresa());
CREATE OR REPLACE FUNCTION public.whatsapp_registrar_verificacao(p_telefone text,p_possui boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE emp uuid:=public.acompanhamento_empresa();
BEGIN
 IF emp IS NULL OR p_telefone !~ '^[0-9]{8,15}$' THEN RAISE EXCEPTION 'Consulta inválida'; END IF;
 INSERT INTO whatsapp_verificacoes VALUES(emp,p_telefone,p_possui,now()) ON CONFLICT(empresa_id,telefone) DO UPDATE SET possui=excluded.possui,verificado_em=now();
END $$;
REVOKE ALL ON FUNCTION public.whatsapp_registrar_verificacao(text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.whatsapp_registrar_verificacao(text,boolean) TO authenticated;
CREATE TABLE IF NOT EXISTS public.oferta_envios (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid NOT NULL REFERENCES public.empresas(id),
 oferta_id uuid NOT NULL REFERENCES public.orcamentos(id), etapa_id text NOT NULL, canal text NOT NULL CHECK(canal IN ('email','whatsapp')),
 status text NOT NULL DEFAULT 'pendente' CHECK(status IN ('pendente','processando','aceito','falhou','cancelado','incerto')),
 criado_em timestamptz NOT NULL DEFAULT now(), enviado_em timestamptz, iniciado_em timestamptz, erro text, provider_id text,
 UNIQUE(oferta_id,etapa_id,canal));
GRANT SELECT ON public.oferta_envios TO authenticated;
GRANT ALL ON public.oferta_envios TO service_role;
ALTER TABLE public.oferta_envios ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS oferta_envios_ler ON public.oferta_envios;
CREATE POLICY oferta_envios_ler ON public.oferta_envios FOR SELECT TO authenticated USING(empresa_id=public.acompanhamento_empresa() AND public.acompanhamento_pode('/orcamentos','read'));
-- Tokens de tarefa são privados: nunca retornam ao navegador.
CREATE TABLE IF NOT EXISTS public.oferta_jobs (envio_id uuid PRIMARY KEY REFERENCES public.oferta_envios(id),token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(), tentativas int NOT NULL DEFAULT 0, solicitado_em timestamptz);
REVOKE ALL ON public.oferta_jobs FROM anon,authenticated;
GRANT ALL ON public.oferta_jobs TO service_role;
ALTER TABLE public.oferta_jobs ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.oferta_aberta(o jsonb,r jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=public AS $$
 SELECT coalesce(o->>'assinado_em','')='' AND coalesce(o->>'ativado_em','')='' AND coalesce(o->>'cancelado','false')!='true'
 AND lower(translate(coalesce(o->>'situacao',''),'áãâéêíóôõúç','aaaeeiooouc')) !~ '(aprovad|aceit|ganh|perdid|reprovad|cancelad|desisten|ativacao|concluid)'
 AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(r->'situacoes') s WHERE lower(trim(s))=lower(trim(o->>'situacao')));
$$;
CREATE OR REPLACE FUNCTION public.oferta_marcar_envio(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NOT (public.acompanhamento_pode('/orcamentos','update') OR public.acompanhamento_pode('/orcamentos','create')) THEN RAISE EXCEPTION 'Sem permissão'; END IF;
 UPDATE orcamentos SET acompanhamento_enviado_em=coalesce(acompanhamento_enviado_em,now()) WHERE id=p_id AND empresa_id=public.acompanhamento_empresa();
 IF NOT FOUND THEN RAISE EXCEPTION 'Oferta não encontrada'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.oferta_marcar_envio(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.oferta_marcar_envio(uuid) TO authenticated;
COMMIT;
CREATE EXTENSION IF NOT EXISTS pg_net;
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE OR REPLACE FUNCTION public.oferta_preparar(p_empresa uuid DEFAULT NULL,p_manual boolean DEFAULT false) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE hoje date:=(now() AT TIME ZONE 'America/Sao_Paulo')::date; n int; j record;
BEGIN
 IF p_manual AND (p_empresa IS DISTINCT FROM public.acompanhamento_empresa() OR NOT public.acompanhamento_pode('/orcamentos','update')) THEN RAISE EXCEPTION 'Sem permissão'; END IF;
 INSERT INTO oferta_envios(empresa_id,oferta_id,etapa_id,canal)
 SELECT o.empresa_id,o.id,e->>'id',c FROM orcamentos o JOIN oferta_regua r ON r.empresa_id=o.empresa_id
 JOIN parceiros p ON p.id=o.parceiro_id AND p.empresa_id=o.empresa_id
 CROSS JOIN LATERAL jsonb_array_elements(r.etapas) e CROSS JOIN LATERAL jsonb_array_elements_text(e->'canais') c
 WHERE r.ativo AND (p_empresa IS NULL OR r.empresa_id=p_empresa) AND o.acompanhamento_enviado_em IS NOT NULL
 AND public.oferta_aberta(to_jsonb(o),to_jsonb(r)) AND (e->>'ativo')::boolean
 AND NOT EXISTS(SELECT 1 FROM kanban_etapas k WHERE k.id::text=to_jsonb(o)->>'kanban_etapa_id' AND coalesce((to_jsonb(k)->>'etapa_ganha')::boolean,false))
 AND hoje-(CASE WHEN e->>'referencia'='envio' THEN (o.acompanhamento_enviado_em AT TIME ZONE 'America/Sao_Paulo')::date ELSE (to_jsonb(o)->>'validade_orcamento')::date END)=(e->>'dias')::int
 AND (p_manual OR (extract(hour FROM now() AT TIME ZONE 'America/Sao_Paulo')::int=r.hora_disparo AND extract(dow FROM hoje)::int=ANY(r.dias_semana)))
 AND coalesce(p.oferta_canais,'ambos') IN ('ambos',c)
 ON CONFLICT(oferta_id,etapa_id,canal) DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 INSERT INTO oferta_jobs(envio_id) SELECT id FROM oferta_envios WHERE status='pendente' ON CONFLICT DO NOTHING;
 -- Interrupções após início do envio são incertas, não reenviadas automaticamente.
 UPDATE oferta_envios SET status='incerto',erro='Execução interrompida; confira no provedor antes de reenviar.' WHERE status='processando' AND iniciado_em<now()-interval '15 minutes';
 FOR j IN SELECT t.* FROM oferta_jobs t JOIN oferta_envios e ON e.id=t.envio_id WHERE e.status='pendente' AND t.tentativas<3 AND (t.solicitado_em IS NULL OR t.solicitado_em<now()-interval '5 minutes') ORDER BY t.solicitado_em NULLS FIRST LIMIT 50 LOOP
  PERFORM net.http_post(url:='https://kvzxnubbdsbfqzcrrwmg.supabase.co/functions/v1/cobranca-regua',headers:='{"Content-Type":"application/json"}'::jsonb,body:=jsonb_build_object('acao','oferta_job','token',j.token),timeout_milliseconds:=15000);
  UPDATE oferta_jobs SET tentativas=tentativas+1,solicitado_em=now() WHERE envio_id=j.envio_id;
 END LOOP;
 UPDATE oferta_envios e SET status='falhou',erro='Agenda sem confirmação após 3 tentativas. Confira a função cobranca-regua.' FROM oferta_jobs j WHERE e.id=j.envio_id AND e.status='pendente' AND j.tentativas>=3 AND j.solicitado_em<now()-interval '5 minutes';
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.oferta_preparar(uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.oferta_preparar(uuid,boolean) TO service_role;
CREATE OR REPLACE FUNCTION public.oferta_executar() RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$ SELECT public.oferta_preparar(public.acompanhamento_empresa(),true); $$;
REVOKE ALL ON FUNCTION public.oferta_executar() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.oferta_executar() TO authenticated;
-- Só o motor com service_role pode consumir tarefas. O token identifica a tarefa agendada.
CREATE OR REPLACE FUNCTION public.oferta_job_assumir(p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v oferta_envios; o jsonb; r jsonb; p jsonb; emp jsonb; etapa jsonb;
BEGIN
 SELECT e.* INTO v FROM oferta_envios e JOIN oferta_jobs j ON j.envio_id=e.id WHERE j.token=p_token FOR UPDATE OF e;
 IF v.id IS NULL OR v.status!='pendente' THEN RETURN NULL; END IF;
 SELECT to_jsonb(x) INTO o FROM orcamentos x WHERE id=v.oferta_id;
 SELECT to_jsonb(x) INTO r FROM oferta_regua x WHERE empresa_id=v.empresa_id;
 SELECT x INTO etapa FROM jsonb_array_elements(r->'etapas') x WHERE x->>'id'=v.etapa_id;
 IF NOT coalesce((r->>'ativo')::boolean,false) OR NOT public.oferta_aberta(o,r) OR NOT coalesce((etapa->>'ativo')::boolean,false) OR NOT (etapa->'canais' ? v.canal)
 OR EXISTS(SELECT 1 FROM kanban_etapas k WHERE k.id::text=o->>'kanban_etapa_id' AND coalesce((to_jsonb(k)->>'etapa_ganha')::boolean,false)) THEN
 UPDATE oferta_envios SET status='cancelado' WHERE id=v.id; RETURN NULL; END IF;
 SELECT to_jsonb(x) INTO p FROM parceiros x WHERE id=(o->>'parceiro_id')::uuid AND empresa_id=v.empresa_id;
 IF p IS NULL OR coalesce(p->>'oferta_canais','ambos') NOT IN ('ambos',v.canal) THEN UPDATE oferta_envios SET status='cancelado' WHERE id=v.id; RETURN NULL; END IF;
 SELECT to_jsonb(x) INTO emp FROM empresas x WHERE id=v.empresa_id;
 UPDATE oferta_envios SET status='processando',iniciado_em=now() WHERE id=v.id;
 RETURN jsonb_build_object('envio',to_jsonb(v),'oferta',o,'regua',r,'cliente',p,'empresa',emp,'etapa',etapa);
END $$;
REVOKE ALL ON FUNCTION public.oferta_job_assumir(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.oferta_job_assumir(uuid) TO service_role;
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname='ofertas-acompanhamento';
SELECT cron.schedule('ofertas-acompanhamento','*/5 * * * *','SELECT public.oferta_preparar();');

-- Consulta todos os campos telefônicos cadastrados, mas apenas nas tabelas autorizadas ao perfil.
CREATE OR REPLACE FUNCTION public.whatsapp_telefones_cadastrados() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE emp uuid:=public.acompanhamento_empresa(); t record; c record; valores jsonb; resultado jsonb:='[]'; caminho text;
BEGIN
 IF emp IS NULL THEN RAISE EXCEPTION 'Faça login'; END IF;
 FOR t IN SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='empresa_id' AND table_name IN ('parceiros','usuarios','pessoas','empresas','empresas_instancias','instancias') LOOP
  caminho:=CASE t.table_name WHEN 'empresas_instancias' THEN '/instancias' WHEN 'instancias' THEN '/instancias' ELSE '/'||t.table_name END;
  IF NOT public.acompanhamento_pode(caminho,'read') THEN CONTINUE; END IF;
  FOR c IN SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=t.table_name AND column_name ~ '^(telefone[0-9]*|celular[0-9]*|whatsapp[0-9]*|fone[0-9]*)$' LOOP
   EXECUTE format('SELECT coalesce(jsonb_agg(%I::text),''[]''::jsonb) FROM public.%I WHERE empresa_id=$1 AND %I IS NOT NULL',c.column_name,t.table_name,c.column_name) INTO valores USING emp;
   resultado:=resultado||valores;
  END LOOP;
 END LOOP;
 IF public.acompanhamento_pode('/empresas','read') THEN
  FOR c IN SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='empresas' AND column_name ~ '^(telefone[0-9]*|celular[0-9]*|whatsapp[0-9]*)$' LOOP
   EXECUTE format('SELECT coalesce(jsonb_agg(%I::text),''[]''::jsonb) FROM public.empresas WHERE id=$1',c.column_name) INTO valores USING emp;
   resultado:=resultado||valores;
  END LOOP;
 END IF;
 RETURN resultado;
END $$;
REVOKE ALL ON FUNCTION public.whatsapp_telefones_cadastrados() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.whatsapp_telefones_cadastrados() TO authenticated;

-- Validação adicional no banco: clientes não podem contornar o formulário.
CREATE OR REPLACE FUNCTION public.oferta_regua_validar() RETURNS trigger
LANGUAGE plpgsql SET search_path=public AS $$
DECLARE e jsonb; ids text[]:='{}'; d int;
BEGIN
 IF cardinality(NEW.dias_semana)<1 OR cardinality(NEW.situacoes)<1 OR jsonb_typeof(NEW.etapas)!='array' OR jsonb_array_length(NEW.etapas)>30 THEN RAISE EXCEPTION 'Configuração inválida'; END IF;
 FOREACH d IN ARRAY NEW.dias_semana LOOP IF d NOT BETWEEN 0 AND 6 THEN RAISE EXCEPTION 'Dia inválido'; END IF; END LOOP;
 FOR e IN SELECT value FROM jsonb_array_elements(NEW.etapas) LOOP
  IF jsonb_typeof(e->'ativo')!='boolean' OR coalesce(e->>'id','')='' OR length(e->>'id')>80 OR (e->>'id')=ANY(ids) OR (e->>'referencia') NOT IN ('envio','validade') OR (e->>'dias')::int NOT BETWEEN -365 AND 365 OR (e->>'referencia'='envio' AND (e->>'dias')::int<0) OR jsonb_typeof(e->'canais')!='array' OR jsonb_array_length(e->'canais')<1 THEN RAISE EXCEPTION 'Etapa inválida'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(e->'canais') c WHERE c NOT IN ('email','whatsapp')) OR length(e->>'whatsapp')>6000 OR length(e->>'mensagem')>6000 OR length(e->>'assunto')>300 THEN RAISE EXCEPTION 'Mensagem inválida'; END IF;
  ids:=array_append(ids,e->>'id');
 END LOOP;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS oferta_regua_validacao ON public.oferta_regua;
CREATE TRIGGER oferta_regua_validacao BEFORE INSERT OR UPDATE ON public.oferta_regua FOR EACH ROW EXECUTE FUNCTION public.oferta_regua_validar();
NOTIFY pgrst, 'reload schema';
