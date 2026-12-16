-- Atende.ai — Abas do Financeiro em Funções + Plano de Contas e Centros de Custo sob Financeiro.
-- Idempotente. Cada perfil herda a permissão que já tem na tela /financeiro.
BEGIN;

-- 1) Excluir uma função passa a limpar as permissões dela (sem erro "registro em uso").
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT con.conname FROM pg_constraint con
    WHERE con.conrelid = 'public.menu'::regclass AND con.contype = 'f'
      AND con.confrelid = 'public.funcoes'::regclass
  LOOP
    EXECUTE format('ALTER TABLE public.menu DROP CONSTRAINT %I', c.conname);
  END LOOP;
  ALTER TABLE public.menu ADD CONSTRAINT menu_funcoes_id_fkey
    FOREIGN KEY (funcoes_id) REFERENCES public.funcoes(id) ON DELETE CASCADE;
END $$;

-- 2) Abas do Financeiro como funções filhas (ocultas do menu lateral).
DO $$
DECLARE r record; pai_id bigint;
BEGIN
  SELECT id INTO pai_id FROM public.funcoes WHERE path = '/financeiro' AND funcoes_pai_id IS NULL LIMIT 1;
  IF pai_id IS NULL THEN RAISE EXCEPTION 'Função /financeiro não encontrada'; END IF;

  -- Telas antigas avulsas: removidas (as abas novas substituem).
  DELETE FROM public.funcoes WHERE path IN ('/plano_contas', '/centro_custos');

  FOR r IN SELECT * FROM (VALUES
    ('/financeiro/receber','Contas a Receber',1),
    ('/financeiro/pagar','Contas a Pagar',2),
    ('/financeiro/caixa','Fluxo de Caixa',3),
    ('/financeiro/controller','Controller',4),
    ('/financeiro/regua','Cobrança automática',5),
    ('/financeiro/bancos','Contas Bancárias',6),
    ('/financeiro/plano','Plano de Contas',7),
    ('/financeiro/centros','Centros de Custo',8)
  ) AS t(path, descricao, ordem) LOOP
    INSERT INTO public.funcoes (descricao, path, funcoes_pai_id, menu_ativo, status, ordem)
    SELECT r.descricao, r.path, pai_id, false, true, r.ordem
    WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = r.path);

    UPDATE public.funcoes SET funcoes_pai_id = pai_id, menu_ativo = false, status = true
    WHERE path = r.path;

    INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
    SELECT m.perfil_id, f.id, m.can_read, m.can_create, m.can_update, m.can_delete
    FROM public.menu m JOIN public.funcoes f ON f.path = r.path
    WHERE m.funcoes_id = pai_id
      AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = f.id);
  END LOOP;
END $$;

COMMIT;
