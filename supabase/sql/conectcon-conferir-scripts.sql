-- Conferência (somente leitura): mostra quais scripts recentes já estão instalados neste banco.
-- Não altera nada. Rode no SQL Editor e veja a coluna "situacao".
WITH esperado(ordem, script, funcao) AS (VALUES
  (1,  'conectcon-perfil-gestor.sql',                         'app_ve_tudo'),
  (2,  'conectcon-perfil-gestor-comissoes-reembolsos.sql',    'reembolso_escopo_gestor'),
  (3,  'conectcon-perfil-gestor-atendimentos.sql',            'app_atendimento_visivel'),
  (5,  'conectcon-perfil-gestor-projetos.sql',                'app_tarefas_visiveis'),
  (6,  'conectcon-perfil-gestor-relatorios-compras.sql',      'gestor_campo_protegido'),
  (7,  'conectcon-perfil-gestor-financeiro-sdr-v2.sql',       'fin_rpc_empresa_financeiro'),
  (8,  'conectcon-perfil-gestor-planner.sql',                 'fn_planner_escopo'),
  (9,  'conectcon-widget-fluxos.sql',                         'widget_fluxo_receber'),
  (10, 'conectcon-consultas-sdr-v2.sql',                      'sdr_email_contexto'),
  (11, 'conectcon-condominios-canais-envio.sql',              'cond_envio_cadeia'),
  (12, 'conectcon-manutencoes-tecnico-prestadora.sql',        'cond_manutencoes_prestadoras'),
  (13, 'conectcon-alterar-senha-master.sql',                  '_senha_motivo_recusa'),
  (14, 'conectcon-contratos-central.sql',                     'fn_contratos_central'),
  (15, 'conectcon-reembolsos-pagamentos.sql',                 'fn_reembolsos_pagamentos'),
  (16, 'conectcon-carteira-avisos.sql',                       'carteira_avisos_despachar'),
  (17, 'conectcon-painel-carteira-v2.sql',                    '_carteira_contexto'),
  (18, 'conectcon-push-atendimentos.sql',                     'push_atend_equipe'),
  (20, 'conectcon-cobranca-pix-encargos.sql',                 'cobranca_pix_conta'),
  (21, 'conectcon-cobranca-comprovacao.sql',                  'fn_cobranca_comprovacao'),
  (22, 'conectcon-crm-consolidado.sql',                       'fn_crm_contatos'),
  (23, 'conectcon-crm-planner.sql',                           'fn_crm_planner_aniversarios')
)
SELECT e.ordem, e.script,
       CASE WHEN EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                         WHERE n.nspname='public' AND p.proname=e.funcao)
            THEN 'instalado' ELSE 'FALTA RODAR' END AS situacao
FROM esperado e
UNION ALL
SELECT 4, 'conectcon-atendimentos-participacao.sql',
       CASE WHEN (SELECT count(*) FROM (VALUES ('atendimentos_participantes'),('atendimentos_etiqueta')) t(nome)
                  WHERE to_regclass('public.'||t.nome) IS NOT NULL
                    AND (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid=to_regclass('public.'||t.nome))
                    AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=t.nome AND p.permissive='PERMISSIVE')) = 0
            THEN 'instalado' ELSE 'FALTA RODAR' END
ORDER BY 1;
