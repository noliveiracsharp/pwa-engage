-- Atende.ai — Etapa P1: segurança das chaves e registros sem empresa
-- Seguro para rodar mais de uma vez. Não apaga nada.

-- 1) Chaves do banco e de IA: reforça que nenhuma tela consegue ler (só o motor do sistema)
REVOKE ALL ON public.financeiro_bancos_credenciais FROM anon, authenticated;
GRANT ALL ON public.financeiro_bancos_credenciais TO service_role;
ALTER TABLE public.financeiro_bancos_credenciais ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financeiro_bancos_credenciais FORCE ROW LEVEL SECURITY;
DO $$ DECLARE p record; BEGIN
  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='financeiro_bancos_credenciais' LOOP
    EXECUTE format('DROP POLICY %I ON public.financeiro_bancos_credenciais', p.policyname);
  END LOOP;
END $$;

REVOKE ALL ON public.empresas_ia_config FROM anon, authenticated;
GRANT ALL ON public.empresas_ia_config TO service_role;
ALTER TABLE public.empresas_ia_config ENABLE ROW LEVEL SECURITY;
DO $$ DECLARE p record; BEGIN
  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='empresas_ia_config' LOOP
    EXECUTE format('DROP POLICY %I ON public.empresas_ia_config', p.policyname);
  END LOOP;
END $$;

-- 2) Preenche a empresa que faltava, herdando do registro pai
UPDATE public.financeiro_bancos_credenciais c SET empresa_id = b.empresa_id
  FROM public.financeiro_contas_bancarias b WHERE b.id = c.conta_bancaria_id AND c.empresa_id IS NULL;
UPDATE public.projetos_atividades a SET empresa_id = t.empresa_id
  FROM public.projetos_tarefas t WHERE t.id = a.tarefa_id AND a.empresa_id IS NULL;
UPDATE public.projetos_tarefas t SET empresa_id = p.empresa_id
  FROM public.projetos p WHERE p.id = t.projeto_id AND t.empresa_id IS NULL;
UPDATE public.faturas f SET empresa_id = s.empresa_id
  FROM public.empresas_assinaturas s WHERE s.id = f.assinatura_id AND f.empresa_id IS NULL;
UPDATE public.atendimentos_mensagem m SET empresa_id = a.empresa_id
  FROM public.atendimentos a WHERE a.id = m.atendimento_id AND m.empresa_id IS NULL;

-- 3) Daqui pra frente: registro novo sem empresa herda do pai automaticamente
CREATE OR REPLACE FUNCTION public.herdar_empresa_pai() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.empresa_id IS NULL THEN
    IF TG_TABLE_NAME = 'projetos_atividades' THEN
      SELECT empresa_id INTO NEW.empresa_id FROM public.projetos_tarefas WHERE id = NEW.tarefa_id;
    ELSIF TG_TABLE_NAME = 'projetos_tarefas' THEN
      SELECT empresa_id INTO NEW.empresa_id FROM public.projetos WHERE id = NEW.projeto_id;
    ELSIF TG_TABLE_NAME = 'atendimentos_mensagem' THEN
      SELECT empresa_id INTO NEW.empresa_id FROM public.atendimentos WHERE id = NEW.atendimento_id;
    ELSIF TG_TABLE_NAME = 'financeiro_bancos_credenciais' THEN
      SELECT empresa_id INTO NEW.empresa_id FROM public.financeiro_contas_bancarias WHERE id = NEW.conta_bancaria_id;
    ELSIF TG_TABLE_NAME = 'faturas' THEN
      SELECT empresa_id INTO NEW.empresa_id FROM public.empresas_assinaturas WHERE id = NEW.assinatura_id;
    END IF;
  END IF;
  RETURN NEW;
END $$;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['projetos_atividades','projetos_tarefas','atendimentos_mensagem','financeiro_bancos_credenciais','faturas'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_herdar_empresa ON public.%I', t);
    EXECUTE format('CREATE TRIGGER trg_herdar_empresa BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.herdar_empresa_pai()', t);
  END LOOP;
END $$;

-- 4) Conferência: registros que ainda estão sem empresa (o ideal é tudo zero,
--    exceto perfil = 1 do Master e tabelas globais como funções/planos)
DO $$ DECLARE r record; n bigint; BEGIN
  CREATE TEMP TABLE IF NOT EXISTS _sem_empresa (tabela text, registros bigint);
  TRUNCATE _sem_empresa;
  FOR r IN SELECT c.table_name FROM information_schema.columns c
            JOIN information_schema.tables t ON t.table_schema=c.table_schema AND t.table_name=c.table_name AND t.table_type='BASE TABLE'
           WHERE c.table_schema='public' AND c.column_name='empresa_id' LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE empresa_id IS NULL', r.table_name) INTO n;
    IF n > 0 THEN INSERT INTO _sem_empresa VALUES (r.table_name, n); END IF;
  END LOOP;
END $$;
SELECT * FROM _sem_empresa ORDER BY registros DESC;
