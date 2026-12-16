-- Atende.ai — Etapa P4: apagar registro apaga junto o que pertence a ele
-- Seguro para rodar mais de uma vez. Só muda a regra das ligações (remove apenas sobras já sem pai).
--  CASCADE  = apagar o pai apaga os filhos (itens da Oferta, mensagens do atendimento...)
--  SET NULL = apagar o pai mantém o registro e só desfaz o vínculo
--  RESTRICT = o banco recusa apagar o pai enquanto houver registros ligados

CREATE OR REPLACE FUNCTION pg_temp.religar(p_tab text, p_col text, p_ref text, p_acao text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE c record;
BEGIN
  IF to_regclass('public.'||p_tab) IS NULL OR to_regclass('public.'||p_ref) IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=p_tab AND column_name=p_col) THEN
    RAISE NOTICE 'Pulado: %.% (não existe)', p_tab, p_col; RETURN;
  END IF;
  FOR c IN SELECT con.conname FROM pg_constraint con
            JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey)
           WHERE con.contype='f' AND con.conrelid = ('public.'||p_tab)::regclass
             AND con.confrelid = ('public.'||p_ref)::regclass AND a.attname = p_col AND array_length(con.conkey,1)=1 LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', p_tab, c.conname);
  END LOOP;
  -- Limpa vínculos que já apontavam para registros inexistentes, para a ligação poder ser recriada
  IF p_acao = 'CASCADE' THEN
    EXECUTE format('DELETE FROM public.%I t WHERE t.%I IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.%I r WHERE r.id = t.%I)', p_tab, p_col, p_ref, p_col);
  ELSE
    EXECUTE format('UPDATE public.%I t SET %I = NULL WHERE t.%I IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.%I r WHERE r.id = t.%I)', p_tab, p_col, p_col, p_ref, p_col);
  END IF;
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.%I(id) ON DELETE %s',
                 p_tab, p_tab||'_'||p_col||'_fkey', p_col, p_ref, p_acao);
END $$;

-- Ofertas
SELECT pg_temp.religar('orcamento_itens',        'orcamento_id', 'orcamentos', 'CASCADE');
SELECT pg_temp.religar('orcamento_comissoes',    'orcamento_id', 'orcamentos', 'CASCADE');
SELECT pg_temp.religar('orcamento_recebimentos', 'orcamento_id', 'orcamentos', 'CASCADE');
SELECT pg_temp.religar('orcamento_interacoes',   'orcamento_id', 'orcamentos', 'CASCADE');
SELECT pg_temp.religar('financeiro_titulos',     'oferta_id',    'orcamentos', 'SET NULL');
SELECT pg_temp.religar('cotacoes',               'orcamento_id', 'orcamentos', 'SET NULL');

-- Atendimentos
SELECT pg_temp.religar('atendimentos_mensagem',      'atendimento_id', 'atendimentos', 'CASCADE');
SELECT pg_temp.religar('atendimentos_etiqueta',      'atendimento_id', 'atendimentos', 'CASCADE');
SELECT pg_temp.religar('atendimentos_participantes', 'atendimento_id', 'atendimentos', 'CASCADE');
SELECT pg_temp.religar('atendimentos_checklists',    'atendimento_id', 'atendimentos', 'CASCADE');

-- Projetos → Tarefas → Atividades → Checklists
SELECT pg_temp.religar('projetos_tarefas',                 'projeto_id',    'projetos',            'CASCADE');
SELECT pg_temp.religar('projetos_atividades',              'tarefa_id',     'projetos_tarefas',    'CASCADE');
SELECT pg_temp.religar('projetos_tarefas_checklists',      'tarefa_id',     'projetos_tarefas',    'CASCADE');
SELECT pg_temp.religar('projetos_tarefas_checklists',      'atividade_id',  'projetos_atividades', 'CASCADE');
SELECT pg_temp.religar('projetos_tarefas_dependencias',    'tarefa_id',     'projetos_tarefas',    'CASCADE');
SELECT pg_temp.religar('projetos_tarefas_dependencias',    'depende_de_id', 'projetos_tarefas',    'CASCADE');
SELECT pg_temp.religar('projetos_tarefas_anexos',          'tarefa_id',     'projetos_tarefas',    'CASCADE');
SELECT pg_temp.religar('projetos_tarefas_anexos',          'atividade_id',  'projetos_atividades', 'CASCADE');
SELECT pg_temp.religar('projetos_atividades_dependencias', 'atividade_id',  'projetos_atividades', 'CASCADE');
SELECT pg_temp.religar('projetos_atividades_dependencias', 'depende_de_id', 'projetos_atividades', 'CASCADE');

-- Outros pais e filhos
SELECT pg_temp.religar('pessoas_camposperson',       'pessoa_id',       'pessoas',             'CASCADE');
SELECT pg_temp.religar('laudos_itens',               'laudo_id',        'laudos_tecnicos',     'CASCADE');
SELECT pg_temp.religar('laudos_fotos',               'laudo_id',        'laudos_tecnicos',     'CASCADE');
SELECT pg_temp.religar('cotacoes_itens',             'cotacao_id',      'cotacoes',            'CASCADE');
SELECT pg_temp.religar('cotacoes_fornecedores',      'cotacao_id',      'cotacoes',            'CASCADE');
SELECT pg_temp.religar('cotacoes_precos',            'cotacao_id',      'cotacoes',            'CASCADE');
SELECT pg_temp.religar('pedidos_compra_itens',       'pedido_id',       'pedidos_compra',      'CASCADE');
SELECT pg_temp.religar('chat_interno_participantes', 'canal_id',        'chat_interno_canais', 'CASCADE');
SELECT pg_temp.religar('chat_interno_mensagens',     'canal_id',        'chat_interno_canais', 'CASCADE');

-- Cliente/fornecedor com contas no Financeiro ou Ofertas: não pode ser apagado (inative-o)
SELECT pg_temp.religar('financeiro_titulos', 'parceiro_id',         'parceiros', 'RESTRICT');
SELECT pg_temp.religar('financeiro_titulos', 'cliente_atendido_id', 'parceiros', 'RESTRICT');
SELECT pg_temp.religar('orcamentos',         'parceiro_id',         'parceiros', 'RESTRICT');

-- Conferência: regra de exclusão de cada ligação ajustada
SELECT conrelid::regclass AS tabela, conname AS ligacao,
       CASE confdeltype WHEN 'c' THEN 'apaga junto' WHEN 'n' THEN 'desfaz vínculo' WHEN 'r' THEN 'bloqueia' ELSE 'padrão' END AS ao_apagar
  FROM pg_constraint WHERE contype='f' AND confdeltype IN ('c','n','r') AND connamespace='public'::regnamespace
 ORDER BY 1, 2;
