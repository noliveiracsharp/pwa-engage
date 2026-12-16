-- Atende.ai — Etapa P2: atalhos de busca (índices) para as telas mais usadas
-- Seguro para rodar mais de uma vez. Não altera nem apaga dados.

-- Financeiro (Contas a Pagar/Receber, Fluxo de Caixa, DRE, régua de cobrança)
CREATE INDEX IF NOT EXISTS ix_titulos_emp_tipo_venc   ON public.financeiro_titulos (empresa_id, tipo, vencimento);
CREATE INDEX IF NOT EXISTS ix_titulos_emp_status      ON public.financeiro_titulos (empresa_id, status, vencimento);
CREATE INDEX IF NOT EXISTS ix_titulos_parceiro        ON public.financeiro_titulos (parceiro_id);
CREATE INDEX IF NOT EXISTS ix_titulos_atendido        ON public.financeiro_titulos (cliente_atendido_id) WHERE cliente_atendido_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_titulos_oferta          ON public.financeiro_titulos (oferta_id) WHERE oferta_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_titulos_origem          ON public.financeiro_titulos (origem_tipo, origem_id) WHERE origem_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_titulos_cartao_venc     ON public.financeiro_titulos (cartao_id, vencimento) WHERE cartao_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_titulos_conta           ON public.financeiro_titulos (conta_bancaria_id);
CREATE INDEX IF NOT EXISTS ix_titulos_nosso_numero    ON public.financeiro_titulos (nosso_numero) WHERE nosso_numero IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_despesas_emp_data       ON public.despesas_lancamentos (empresa_id, data);
CREATE INDEX IF NOT EXISTS ix_despesas_titulo         ON public.despesas_lancamentos (titulo_id);

-- Atendimentos e WhatsApp (abrir conversa, receber mensagem, fila)
CREATE INDEX IF NOT EXISTS ix_msg_atendimento_data    ON public.atendimentos_mensagem (atendimento_id, criado_em);
CREATE INDEX IF NOT EXISTS ix_msg_zapi                ON public.atendimentos_mensagem (message_id_zapi) WHERE message_id_zapi IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_atend_emp_etapa         ON public.atendimentos (empresa_id, kanban_etapa_id);
CREATE INDEX IF NOT EXISTS ix_atend_emp_ultimo        ON public.atendimentos (empresa_id, dt_ultimo_whatsapp DESC);
CREATE INDEX IF NOT EXISTS ix_atend_pessoa            ON public.atendimentos (pessoas_id);
CREATE INDEX IF NOT EXISTS ix_atend_chat              ON public.atendimentos (instancia_id, whatsapp_chat_id);
CREATE INDEX IF NOT EXISTS ix_atend_responsavel       ON public.atendimentos (usuario_responsavel_id);
CREATE INDEX IF NOT EXISTS ix_atend_etiqueta          ON public.atendimentos_etiqueta (atendimento_id);
CREATE INDEX IF NOT EXISTS ix_pessoas_emp_tel         ON public.pessoas (empresa_id, telefone);
CREATE INDEX IF NOT EXISTS ix_pessoas_parceiro        ON public.pessoas (parceiro_id);

-- Ofertas e Kanban
CREATE INDEX IF NOT EXISTS ix_orc_emp_etapa           ON public.orcamentos (empresa_id, kanban_etapa_id);
CREATE INDEX IF NOT EXISTS ix_orc_emp_data            ON public.orcamentos (empresa_id, dt_orcamento DESC);
CREATE INDEX IF NOT EXISTS ix_orc_parceiro            ON public.orcamentos (parceiro_id);
CREATE INDEX IF NOT EXISTS ix_orc_vendedor            ON public.orcamentos (usuario_id);
CREATE INDEX IF NOT EXISTS ix_orc_proxima_acao        ON public.orcamentos (empresa_id, proxima_acao_em) WHERE proxima_acao_em IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_orc_itens_orc           ON public.orcamento_itens (orcamento_id, ordem);
CREATE INDEX IF NOT EXISTS ix_orc_itens_item          ON public.orcamento_itens (item_id);
CREATE INDEX IF NOT EXISTS ix_orc_itens_pagador       ON public.orcamento_itens (faturar_para_id) WHERE faturar_para_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_orc_comissoes           ON public.orcamento_comissoes (orcamento_id);
CREATE INDEX IF NOT EXISTS ix_kanban_etapas_nome      ON public.kanban_etapas (kanban_nome_id, ordem);

-- Cadastros
CREATE INDEX IF NOT EXISTS ix_parceiros_emp_doc       ON public.parceiros (empresa_id, documento);
CREATE INDEX IF NOT EXISTS ix_parceiros_pai           ON public.parceiros (parceiro_pai_id) WHERE parceiro_pai_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_itens_emp               ON public.itens (empresa_id, status);
CREATE INDEX IF NOT EXISTS ix_estoque_item_data       ON public.estoque_movimentacoes (item_id, dt_movimento);
CREATE INDEX IF NOT EXISTS ix_usuarios_emp            ON public.usuarios (empresa_id);
CREATE INDEX IF NOT EXISTS ix_menu_perfil             ON public.menu (perfil_id, funcoes_id);

-- Projetos
CREATE INDEX IF NOT EXISTS ix_tarefas_projeto         ON public.projetos_tarefas (projeto_id, ordem);
CREATE INDEX IF NOT EXISTS ix_tarefas_espaco_status   ON public.projetos_tarefas (espaco_id, status_id);
CREATE INDEX IF NOT EXISTS ix_atividades_tarefa       ON public.projetos_atividades (tarefa_id);
CREATE INDEX IF NOT EXISTS ix_checklists_tarefa       ON public.projetos_tarefas_checklists (tarefa_id);
CREATE INDEX IF NOT EXISTS ix_projetos_emp            ON public.projetos (empresa_id, espaco_id);

-- Auditoria e chat interno
CREATE INDEX IF NOT EXISTS ix_chat_msg_canal          ON public.chat_interno_mensagens (canal_id, created_at);

-- Atualiza as estatísticas para o banco já usar os atalhos
ANALYZE public.financeiro_titulos, public.atendimentos_mensagem, public.atendimentos,
        public.orcamentos, public.orcamento_itens, public.parceiros, public.projetos_tarefas;

-- Conferência: atalhos criados por tabela
SELECT tablename AS tabela, count(*) AS atalhos FROM pg_indexes
 WHERE schemaname='public' AND indexname LIKE 'ix\_%' GROUP BY 1 ORDER BY 1;
