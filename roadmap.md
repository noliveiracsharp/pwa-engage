## Agentes de Diagnóstico e Auto-Cura (Watchdog)
- [x] Fases 1 e 2: script do banco (agentes, diagnósticos, comandos, travas do link público, duas chaves de auto-cura, 3 minutos para offline, vínculo ao atendimento), regras com testes, entrega de comandos, simulação identificada e endereço de retorno do serviço externo.
- [x] Fase 3: tela Agentes (lista com situação, ficha com dados, serviços com as duas chaves, equipamentos, instalação com chave exibida uma vez, diagnósticos e simulação).
- [x] Fase 4: página do cliente /diagnostico/$token, "Diagnóstico do servidor" no menu ⋮ do atendimento (gerar, enviar ou copiar o link, acompanhar resultados) e "Abrir OS" para equipamento sem comunicação.
- [x] Tela liberada a quem acessa Atendimentos e chave por empresa "Usa Agentes de Diagnóstico" (desligada por padrão; some o menu e a ação no atendimento, e o banco recusa o painel).
- [x] 30 testes passaram (regras, banco e servidor); tela Agentes e página do cliente conferidas em 1280/390/320 px com sessão e banco simulados, sem gravações reais; revisão independente sem críticos/altos. Janela do atendimento não foi aberta no navegador.
- [x] Script reaplicado e chave ligada pelo usuário; Agentes virou aba dentro de Atendimentos (barra única), o menu atualiza ao salvar a empresa e Funções identifica o modelo do sistema.
- [ ] Publicar a versão com a aba Agentes dentro de Atendimentos e testar a simulação no sistema real — depende do usuário.
- [ ] Depois: limite da auto-cura automática (parar após tentativas seguidas) e aviso à equipe quando um servidor ficar offline.
- [ ] Serviço externo dos agentes (Hub) e variáveis AGENTE_HUB_URL / AGENTE_HUB_SEGREDO no servidor — depende do usuário; até lá só a simulação funciona.

## Atendimentos — avaliação do cliente
- [x] Script cria a mensagem opcional de agradecimento ausente em instalações antigas e preserva a personalizada ao reaplicar; protocolo interpolado não repete # quando já vem com o símbolo. 36 testes passaram; Portal conferido em 1280/390/320 px com respostas simuladas; revisão sem críticos/altos.
- [x] Pesquisa vinculada à mensagem do WhatsApp; resposta com estrelas grava no protocolo certo mesmo com outro chamado aberto; número de menu preservado; reserva para banco sem o script.
- [x] Portal do cliente: área para avaliar protocolos encerrados sem nota e estrelas nos já avaliados. 17 testes passaram; Portal conferido em 1280/390/320 px com respostas simuladas.
- [x] Usuário confirmou função v2 instalada e executou o ALTER TABLE da mensagem de agradecimento; Portal já computava notas. Nenhuma mensagem WhatsApp real verificada após o ALTER.
- [ ] Publicar a correção do protocolo e conferir uma avaliação real pelo WhatsApp refletida no Portal e Dashboard — depende do usuário; versão v2 do script entregue para futuras instalações.

## Atendimentos — menu, identificação e avisos
- [x] Menu organizado em todos os dispositivos; transferência reutiliza as regras da lateral, com busca e proteção contra cliques repetidos.
- [x] Nome real + apelido nos balões públicos, lista e participantes; notas internas seguem somente com o real.
- [x] Leitura só após carregar mensagens e com página em foco, atualização da lista/selo, avisos ao voltar à fila, vínculos carregados previamente, contador Equipe refeito e menos canais/recargas redundantes. Chat reutiliza usuários do apoio. 53 testes passaram; 1280/390/320 px com dados simulados: menu, busca, transferência, leitura, sino e painel. Revisão independente sem críticos/altos.
- [ ] Conferir gatilhos, contagem total e recebimento real no banco próprio — depende do acesso do usuário.

## Produtos e Serviços — cálculo inverso
- [x] Chave opcional para calcular custo a partir de venda, margem e imposto; padrão atual preservado, quatro casas e validação sem alterar registros até salvar.
- [x] 34 testes passaram; cadastro real isolado conferido em 1280/390/320 px com dados simulados: custo, percentuais preservados, bloqueio de valores inválidos, salvamento simulado e retorno ao modo original. Compilação OK; nenhuma gravação real.
- [ ] Publicar e conferir no servidor próprio — depende do usuário.

## Emissão fiscal — consumidor final e interpretação
- [x] Restaurar consumidor final para destinatário sem IE, preservando o código do produto.
- [x] Botão Interpretar erro na grade e na fila, com orientações locais e sem reenvio automático.
- [x] 16 testes passaram; interpretação na grade conferida em 1280/390 px, teclado e reabertura sem transmissões. Revisão independente sem críticos/altos; fila não exercitada no navegador.
- [ ] Atualizar o emissor no banco próprio, publicar e conferir emissão real — depende do usuário.

## Ambiente de emissão fiscal
- [x] Identificação de Homologação/Produção na tela e na geração/prévia; confirmar novamente a configuração antes de exibir a confirmação de emissão, sem trocar o ambiente.
- [x] 23 testes passaram; ambos os ambientes, confirmações individual/lote, mudança durante a prévia, falha e recuperação de consulta conferidos em 1280/390 px com respostas simuladas, sem emissão ou gravação real. Compilação OK.
- [ ] Publicar e conferir a configuração real da empresa — depende do usuário.

## Código do cadastro nas notas fiscais
- [x] Mostrar na prévia e enviar no campo próprio da NF-e, preservando descrição completa e notas autorizadas.
- [x] 22 testes passaram: Oferta/título, código ausente, motor e projeção SQL; prévia e salvamento conferidos em 1280/390 px com respostas simuladas, sem transmissão real. Revisão independente sem críticos/altos.
- [x] Usuário informou que concluiu a instalação, atualização do motor e publicação; emissão real não verificada aqui.

## Dados fiscais com IA
- [x] Sugestão individual e em lote com prévia, preservando campos preenchidos por padrão.
- [x] 15 testes passaram: preservação, autorização, validação de códigos, conclusão da IA e falha de catálogo; ficha/lote em 1280/390 px com respostas simuladas. Revisão independente sem críticos/altos.
- [x] Sugestões usam a chave de IA da empresa quando configurada; falha mostra o motivo e limite de 30 itens fica destacado (21 testes; 1280/390 px com respostas simuladas).
- [ ] Em conectcon.app a IA da plataforma não respondeu: cadastrar a chave em Empresas → Inteligência Artificial e gerar novamente — depende do usuário.
- [ ] Instalar conectcon-itens-fiscal-ia.sql no banco próprio, publicar e validar uma classificação real com o contador — depende do usuário.

## Descrição completa dos itens
- [x] Unificar descrição, marca, modelo e detalhe na Oferta, PDF e notas fiscais, incluindo a régua automática.
- [x] 27 testes passaram; lista, edição, PDF e prévia fiscal conferidos em 1280/390 px com dados simulados, sem transmissão de notas nem mudanças reais.
- [ ] Executar script fiscal no banco próprio e publicar — depende do usuário.

## Notas fiscais canceladas em Contas a Receber
- [x] Refletir o cancelamento nas parcelas e preservar o histórico da nota, sem mudar dívidas, pagamentos, boletos e travas de emissão.
- [x] Testar cancelamento direto e por Oferta, substituição, reaplicação e escopo de empresa; grade e ficha conferidas em 1280/390 px com respostas simuladas.
- [ ] Executar conectcon-notas-canceladas-parcelas.sql no banco próprio e publicar — depende do usuário.

## Contas a Receber — parcelas da Oferta
- [x] Link "Oferta #número" sem o # duplicado.
- [x] Aviso quando as parcelas de implantação não somam o total da Oferta (só aviso, sem correção automática).
- [ ] Regularizar as parcelas da Oferta #2026-0007 (2/10 a 10/10 e a diferença da 1/10) — depende do usuário.

## Fluxos de Atendimento — requisição HTTP
- [x] Edição de todos os blocos em modal sobre a ficha da Empresa; cliques, rolagem, teclado, ações fixas, retorno à ficha e simulador conferidos em 1280/390 px com dados simulados, sem gravações reais. 29 testes passaram; compilação OK.
- [x] Botão Variável ao lado (linha única) ou acima (texto longo) do campo, sem cobrir o texto.
- [x] Modelos de requisição por empresa: salvar, usar como cópia independente, marcar o padrão dos novos blocos e excluir.
- [x] Tratamento de erro no bloco: repetir erro temporário (até 3 vezes, 1/2/5 s), saída Falha só no fim, e "Seguir o fluxo mesmo se falhar" com saída única.
- [x] Fluxo em destaque dentro da ficha da empresa: ficha larga na aba de Fluxos, desenho na altura livre e enquadrado ao abrir.
- [x] 14 testes de regras + 5 do script; conferido em 1440 e 390 px com fluxo e banco simulados, sem gravar nada.
- [ ] Rodar conectcon-fluxos-http-modelos.sql e validar com uma API real — depende do usuário.

## Equipe dentro da empresa escolhida
- [x] Colaboradores, Perfil de Acesso, Fluxos e Pessoas viram abas dentro da ficha da empresa; Master trabalha na empresa aberta, sem trocar a empresa do topo. Funções continua única para o sistema.
- [x] Abas de equipe saíram do topo de Empresas (resposta do usuário: só dentro da empresa); ficam no topo apenas para quem não consegue abrir a própria empresa na lista.
- [x] Master sem empresa escolhida no cadastro do colaborador grava na empresa em uso, não na empresa do próprio Master.
- [x] 4 testes; ficha real conferida em 1280 e 390 px com o usuário de teste e Master simulado, gravações bloqueadas.
- [x] Tela branca em Empresas corrigida; 6 testes e abertura da lista/ficha em 1280 e 440 px, sem erros no navegador nem gravações reais.
- [ ] Validar com um Master real abrindo outra empresa — depende do usuário.

## Preços de produtos e serviços — quatro casas decimais
- [x] Permitir digitação e exibição de até quatro casas no custo e na venda, incluindo recálculo do catálogo.
- [x] 29 testes passaram; script reaplicado em banco de teste preserva valores; cadastro conferido em 1280/390/320 px, sem gravações reais. Compilação OK; revisão sem críticos/altos.
- [ ] Executar script no banco próprio e publicar — depende do usuário.

## Integração CRM e Planner
- [x] Corrigir nomes de empresas nos três caminhos do SQL (instalação, ações e aniversários); testes usam titulo/nome sem os aliases de parceiros.
- [x] Próximas ações viram tarefas vinculadas, sem duplicar ao editar; conclusão preservada no Planner.
- [x] Aniversários anuais no calendário, separados de produtividade e disparos.
- [x] Filtros processados de leads sem contato há mais de 30/60 dias e nunca contatados.
- [x] 28 testes passaram; controles reais isolados com dados simulados em 1280/390/320 px; revisão independente sem críticos/altos.
- [ ] Instalar novo script e validar dados reais — depende do banco próprio do usuário.

## Chat da equipe — badges nas abas e abertura direta
- [x] Badges de contagem nas abas Atendentes, Grupos e Tarefas, alinhados ao badge do ícone lateral (sem chaves órfãs de outra empresa).
- [x] Abertura automática na aba com notificações; atendentes e grupos com não lidas no topo; grupos recém-criados reconhecidos em tempo real.
- [ ] Conferir recebimento em tempo real entre dois usuários após publicar — depende do uso real.

## CRM consolidado no cliente
- [x] Lead no cadastro (chave "É Lead?"), selo e filtro na lista; Oferta ganha converte em cliente e registra na linha do tempo.
- [x] Contatos do relacionamento na aba CRM (separados dos contatos de cobrança): cargo, telefone, e-mail, nascimento, aniversário e relacionamento a cada X dias (padrão 90), com mensagens padrão da empresa.
- [x] Envio automático com tentativa única por contato/tipo/dia, sem repetir envio incerto; registro na linha do tempo. Serviço de envios v27.
- [x] Oferta sem aba de CRM, com atalho "CRM do cliente".
- [x] 16 testes (regras e script reaplicado em banco de teste); telas reais com o usuário de teste e respostas simuladas em 1280/390/320 px, sem gravar nada. Nenhuma mensagem real enviada.
- [x] Conferidor do usuário indicou conectcon-crm-consolidado.sql instalado.
- [ ] Confirmar serviço cobranca-regua v27 e conferir mensagens reais de aniversário/relacionamento — depende do usuário.
- [x] Próxima ação do CRM virar lembrete no Planner — entregue com conectcon-crm-planner.sql.
- [x] Visão de leads sem contato há 30/60 dias — entregue com conectcon-crm-planner.sql.

## Comprovação de envios e notas fiscais
- [x] Histórico por título em Contas a Receber e Notas Fiscais; canal/destino/eventos separados, limites de comprovação explícitos, selos clicáveis e alerta conservador de autorização posterior.
- [x] Consulta protegida por empresa e permissão; 10 testes passaram, SQL reaplicado em banco de teste. Controles reais isolados com respostas simuladas em 1280/390/320 px: abertura pelos selos, destinatários, eventos, alerta, ausência do script, atualizar e fechar; sem transbordo, mensagens ou alterações reais. Revisão independente sem achados críticos/altos.
- [x] Conferidor enviado pelo usuário indicou instalado; isso verifica presença, não todas as definições/políticas.
- [ ] Validar evidências reais do histórico — depende do usuário.

## Cobrança vencida — situação automática e Pix com encargos
- [x] Identificar atraso ao abrir e consultar automaticamente o boleto existente, com aviso em caso de indisponibilidade e nova consulta manual.
- [x] Mostrar saldo, multa única, juros simples mensais / 30 por dia e total para hoje; Pix estático atualizado, sem alterar o valor do título ou o Pix dinâmico do banco.
- [x] Pagamento confirmado remove Pix e bloqueia envio; boleto cancelado não cancela a dívida.
- [x] Serviço v26 recalcula o Pix no envio manual e na leitura pública; consulta de taxas exclusiva do serviço por título e empresa, sem mudar as permissões das telas.
- [x] 38 testes passaram; Deno check e compilação OK; janela real com respostas simuladas em 1280/390/320 px: consulta única, atraso, pagamento confirmado, banco indisponível, nova consulta e Pix dinâmico preservado. Nenhum boleto emitido ou mensagem enviada.
- [x] Conferidor do usuário indicou conectcon-cobranca-pix-encargos.sql instalado.
- [ ] Confirmar motor de envios atualizado (v27 inclui v26) e conferir cobrança real — depende do usuário.

## Próximas frentes
- [ ] Espaços & Reservas sob Perfil Gestor.
- [ ] Documento do contrato da Oferta acessível diretamente na ficha do cliente.
- [ ] Conferir endereços de retorno do login em produção e homologação — depende das configurações do usuário.
- [ ] Investigar as quatro falhas de testes legados relatadas anteriormente; não exercitadas nesta alteração.
- [ ] Validar portal do morador com conta vinculada a uma unidade e arrastar por toque em aparelhos reais — depende do acesso e dos aparelhos.
- [x] Motor de cobrança v25 e migração do domínio: usuário informou conclusão; v26 é atualização nova, não reaplicação do v25.

## Fatura do cartão: conferência e aprovação
- [x] Identificar e destacar parcelas antecipadas com estorno integral correspondente, sem desmarcar automaticamente; botões de seleção do conjunto, filtro e aviso de seleção parcial. Mesmo cartão/loja, série completa, valor exato; ambiguidades não casam. Contas já lançadas não são alteradas.
- [x] 36 testes passaram; aviso real isolado conferido com dados simulados em 1280/390/320 px: marcar/desmarcar 11 linhas preserva o total, filtro, seleção parcial e bloqueio com linha já lançada; compilação OK.
- [ ] Revalidar o destaque com o PDF real e os lançamentos gravados em homologação — o anexo desta sessão estava ilegível (conteúdo zerado); solicitar novo envio. Nenhuma conta foi gravada.
- [x] PDF abre a janela de conferência; cada compra vira um lançamento [CC] com fornecedor, centro de custo/projeto e categoria próprios; nada grava antes de aprovar.
- [x] Pergunta sobre parcelas de meses anteriores (padrão: não). Não = só a atual e as futuras, com as anteriores exibidas como pagas na conta; sim = entram como pagas.
- [x] Contas a Pagar: chave "agrupar por fatura / compra por compra"; numeração 3/6 preservada.
- [x] 29 testes passaram; janela conferida em 1280/390/320 px com fatura de teste e gravação simulada (nada foi lançado na base real).
- [x] Fatura real do Inter (dez/2026) lida pelo leitor: 91 linhas, fecha em R$ 14.825,65; parcelas antecipadas sem futuras, crédito internacional não abatido desmarcado, moeda de origem e cotação visíveis.
- [ ] Aprovar a fatura de dezembro em homologação e conferir os lançamentos gravados — depende do usuário (nada foi gravado na base real).
- [ ] Confirmar com o banco os 7 débitos "REV CR COMPRA INTERNAC" (R$ 3.920,56) e os 6 créditos OPENAI (R$ 3.709,68) que não abateram a fatura — depende do usuário.

## Atribuição a partir da Triagem
- [x] Sair da Triagem pelo chat mantém quem assumiu como responsável e não depende do registro de participação; transferência entre departamentos segue exigindo.
- [x] Script do banco cria a permissão que faltava em participantes/etiquetas, sem tocar regras existentes; conferência somente leitura dos scripts instalados.
- [x] 28 testes passaram (regra, script reaplicado, perfil gestor). Celular 390 px: transferência com gravação recusada mostra o aviso e nada grava. Saída da Triagem não foi vista no navegador (sem conversa em Triagem aberta no momento).
- [ ] Rodar conectcon-atendimentos-participacao.sql e conectcon-conferir-scripts.sql, publicar e repetir a atribuição no iPhone — depende do usuário.

## Cabeçalho do atendimento no celular
- [x] Sininho/ligação no menu mobile, estrelas sob o nome, protocolo discreto e Kanban/Fila explícitos.
- [x] Conversa Portaria Biografia conferida em 320/390/440/1280 px; menu por toque/teclado, diálogo do sininho, estrelas sob o nome e desktop preservados. Tema escuro conferido; cinco testes do sininho passaram; nenhum envio efetuado.
- [x] Separar identificação, contexto e ações; manter desktop e operações existentes.
- [x] Conversa real conferida em 320/390/440 px e 1280 px; botões de 44 px no celular, menus e painel do contato preservados; compilação OK.
- [ ] Publicar e conferir no iPhone do usuário — depende da publicação e do aparelho.

## Consultas restantes e autorização de envios SDR
- [x] 88 leituras nominais migradas + consulta de versão e organizador da chamada; retornos implícitos substituídos por projeções nominais. Cliente/sessão/filtros/paginação/count preservados.
- [x] sdr_email_contexto autoriza responsável/gestão na sessão real antes do envio; cobranca-regua v24 mantém os demais envios e cron existentes.
- [x] Chave padrão removida; push, interfone e widget exigem INTERFONE_WHATS_SEGREDO já cadastrada, sem expor seu valor.
- [x] 51 testes passaram; build OK e Deno check do motor v24 OK. Navegador conferido em 1280/390/320 px com SDK real e respostas simuladas. Achado sobre rascunho de chat corrigido e testado; revisão complementar sem novos achados, mas parcial.
- [ ] Conferir chave equivalente no banco próprio; executar conectcon-consultas-sdr-v2.sql e publicar cobranca-regua-v24-revisada.ts e o sistema — depende do usuário.
- [ ] Conferir os fluxos reais de Chat interno, Assembleias, Atendimentos/Manutenções do condomínio, Kanban, Clientes, Financeiro, Fluxos e Projetos: revisão complementar não concluiu todos os contratos desses consumidores, e os dados reais não foram exercitados.

## Consultas sem asterisco — etapa atual
- [x] Retirar os select com asterisco explícitos em src; Documentos, campos personalizados, empresas, permissões, link do Planner e Galeria passam a usar procedures.
- [x] Impedir leitura direta no mecanismo compartilhado após erro de procedure; script cria apenas procedures ausentes sobre tabelas com RLS, sem sobrescrever as existentes.
- [x] Retornos de manutenção, etapa do Kanban e atendimento usam campos nominais; relatórios personalizados consultam somente ao clicar em Processar.
- [x] 27 testes passaram; compilação OK; consultas reais do código servido conferidas com respostas simuladas em 1280/390/320 px, incluindo contagem sem download e erros sem leitura direta. Revisão independente: três achados corrigidos (token da OS, contagem e preservação da galeria).
- [ ] Instalar o script no banco próprio antes de publicar e conferir dados reais — depende do usuário.
- [x] Leituras nominais restantes em src e retornos implícitos migrados na etapa Consultas + SDR. Scripts históricos externos preservados; não afirmar validação de todo o banco real.

## Perfil gestor no Planner e Agendas
- [x] Proteger tarefas pessoais, delegadas, reuniões, expediente e bloqueios no banco, sem alterar links públicos ou delegação.
- [x] Usar a chave de gestão na seleção/sobreposição de agendas; preservar convites, edição e navegação mobile.
- [x] 35 testes passaram; SQL reaplicado em banco de teste. 15 verificações no navegador em 1280/390/320 px, com dados simulados, incluindo tema escuro e aviso sem SQL; revisão independente sem achados. Script entregue para banco próprio.
- [ ] Executar SQL e conferir agendas/compromissos reais após publicar — depende do usuário.

## Correção do script Perfil gestor — Financeiro e SDR
- [x] Adaptar a seleção de empresa do controller à definição enviada, sem sobrescrever cálculos, filtros ou registros.
- [x] Testar instalação, reaplicação, permissões, filtros e preservação da função; entregar SQL revisado (v2).
- [ ] Executar o SQL revisado no banco próprio e confirmar resultado — depende do usuário.

## Perfil gestor em Relatórios e em Cotações & Compras
- [x] Painel Comercial e DRE de Ofertas: quem não é gestor vê só as próprias Ofertas e a própria meta, com aviso; metas e probabilidades do funil só a gestão altera (tela e banco).
- [x] Board, Cockpit de KPIs, Cobertura da recorrência e DRE Gerencial abrem só para perfis de gestão, sem consultar o financeiro para os demais.
- [x] Cotações: todos seguem vendo todas (decisão do usuário); regras de aprovação só a gestão altera (tela e banco).
- [x] 12 testes aprovados (script reaplicado em banco de teste); telas conferidas como analista simulado e como gestor em 1280/390/320 px, claro e escuro.
- [ ] Rodar conectcon-perfil-gestor-relatorios-compras.sql, publicar e conferir com um analista real — depende do usuário no banco próprio.
- [ ] Os dados financeiros desses relatórios continuam liberados pelas permissões do Financeiro (a trava é da tela) — aguarda o usuário dizer se quer travar também no banco.

## Perfil gestor em Projetos e Tarefas
- [x] Banco: quem não é gestor vê a tarefa em que é responsável, que abriu ou em que tem atividade, e o projeto dela; Gestor do projeto e quem criou veem o projeto inteiro; atividades, checklists, anexos, dependências e comentários seguem a tarefa.
- [x] Tela: aviso de visão parcial, andamento "das suas tarefas", confirmação ao sair de tarefa/atividade, excluir e imprimir projeto só para gestão ou dono; link do cliente abre o projeto inteiro para qualquer pessoa.
- [ ] Rodar conectcon-perfil-gestor-projetos.sql, publicar e conferir com um analista e um gestor reais — depende do usuário no banco próprio.
- [x] Planner: tarefas pessoais/delegadas e agendas seguem a chave de gestor; aguarda execução de conectcon-perfil-gestor-planner.sql e validação real.

## Perfil gestor em Atendimentos e Chat
- [x] Proteger lista, busca, mensagens, histórico e ações pelo mesmo escopo de empresa, responsável, participação e fila permitida.
- [x] Adaptar abas e acesso direto ao Dashboard, preservando permissões e transferências (chat e painel do contato).
- [x] 27 testes aprovados; interface conferida em 1280/390/320 px com respostas simuladas, incluindo Histórico de participação encerrada e bloqueio do Dashboard. Script entregue para o banco próprio.
- [ ] Executar conectcon-perfil-gestor-atendimentos.sql, publicar e conferir atendente/gestor com conversas reais — depende do usuário no banco próprio.

# Roadmap

## Navegação no celular
- [x] Planner: atalhos e agendas em gaveta, agenda abrindo no dia, visões de vários dias deslizando de lado, cabeçalho em linhas organizadas.
- [x] Fluxo de atendimento: cabeçalho em duas linhas, com nome, instância, ativo e exclusão em "Ajustes".
- [x] Kanban: cabeçalho quebra em linhas e só as colunas deslizam; Produtos e Serviços: ações da página em menu; Cobrança automática: Salvar sempre visível.
- [x] Cartões de resumo na faixa deslizante padrão: Projetos, Contas a Pagar/Receber, Fluxo de Caixa e Reembolsos.
- [x] Conferido com o usuário de teste em 320/390 px (claro e escuro) e 768/1280 px sem mudança no desktop; varredura de 34 telas sem vazamento lateral fora das tabelas.
- [x] Vertical Condomínios (gestão): 17 seções e 45 abas conferidas em 390 e 320 px com o Condominio Conectcon; corrigidos Enquetes, Equipe, Preventivas, Estoque, Obras, Interfone, Assuntos & SLA, Gestão & Terceiros, Meu Condomínio, Espaços e Terceirizados; nome do condomínio na barra da seção e Transferências como ícone.
- [ ] Portal do morador: conferir no celular entrando como morador — aguarda a senha do usuário teste@teste.com (as telas compartilhadas com a gestão já foram ajustadas).
- [x] Arrastar com o dedo (tocar e segurar) no Kanban, no quadro do Planner e nos quadros de Projetos e Tarefas, com rolagem automática na borda; mouse inalterado. Conferido em 390/320 px com toque simulado e gravação bloqueada, e no computador com o mouse.
- [ ] Conferir o arrastar com o dedo em um iPhone e um Android reais após publicar — depende do aparelho do usuário.
- [x] Arrastar com o dedo também nas pastas de Projetos, na ordenação de linhas das tabelas (Funções) e nos blocos dos Fluxos (tablet). Tabela e Fluxos conferidos com toque simulado; pastas de Projetos não conferidas no navegador (usuário de teste sem pastas).

## Manutenções — técnico, registro e prestadora no condomínio
- [x] Técnico que executa apontado em campo próprio e quem registrou guardado pelo banco, em ordens e preventivas (prestadora e condomínio), listas, calendário, relatório e link público.
- [x] Ordem da prestadora para cliente condomínio aparece em Condomínios → Manutenções como "Realizada por", somente consulta (lista, calendário e relatório).
- [ ] Rodar conectcon-manutencoes-tecnico-prestadora.sql e conferir com ordens reais após publicar — depende do usuário no banco próprio.

## Central de contratos no cliente e linha em evidência
- [x] Aba Contrato e Rescisão em tabela clicável (cartões no celular) com serviços, soma, PDF e situação; detalhe da contratação com itens e atalho para a Oferta.
- [x] Contrato anterior ao sistema com data de início livre e serviços recorrentes (mensalidade = soma), contando no Painel da Carteira até ser rescindido; PDF do contrato por contratação em pasta privada.
- [x] Linha clicada ou marcada no check em evidência em todas as tabelas.
- [x] Testes das regras, do acesso por empresa e da Carteira; telas reais conferidas com respostas simuladas em 1920/1280/1024/820/768/390/320 px, claro/escuro. Script entregue em Arquivos.
- [ ] Rodar conectcon-contratos-central.sql, cadastrar os contratos antigos e conferir a Carteira com dados reais — depende do usuário no banco próprio.
- [ ] Abrir o documento do contrato gerado pela Oferta direto dentro do cliente (hoje há o atalho "Abrir a Oferta" e o PDF anexado) — aguarda o usuário dizer se o atalho basta.

## Reembolsos — datas de pagamento e empresa padrão
- [x] Lista mostra data real ou prevista de pagamento, parcelas, solicitante, favorecido e quem aprovou; filtro de mês por data da despesa ou de pagamento, com total do mês.
- [x] Estrela de empresa padrão no topo (menu do usuário em celular/tablet); o próximo acesso abre nela.
- [x] Testes das regras e da consulta protegida (quem vê o quê); componentes reais conferidos em 1920/1280/1024/820/768/390/320 px, claro/escuro, com dados simulados. Script SQL entregue em Arquivos (opcional: sem ele a tela usa a leitura existente).
- [ ] Rodar conectcon-reembolsos-pagamentos.sql e conferir com reembolsos reais após publicar — depende do usuário no banco próprio.

## Navegação mensal e alinhamento dos filtros
- [x] Acrescentar setas no filtro de mês de Reembolsos, preservando o mês selecionado e os demais filtros.
- [x] Retirar espaço vazio após a seta direita no seletor compartilhado de período.
- [x] 22 testes passaram; controles reais isolados em sete larguras (320 a 1920 px), nos dois temas: navegação entre anos, seleção de mês, busca preservada, períodos existentes e sem espaço excedente. Compilação OK.
- [ ] Conferir nas telas com os dados reais após publicação — depende da sessão do usuário no banco próprio.

## Carteira — demandas e avisos comerciais
- [x] Corrigir nomenclatura e separar criação de demanda da Oferta; badge conta demandas pendentes e em Oferta, inclusive do revendedor.
- [x] Configurar destinatários e canais por fornecedora, enfileirar somente novas demandas e integrar cobranca-regua v22 com reserva única e sem reenvio incerto.
- [x] 33 testes passaram (SQL reaplicável, isolamento, canais, duplicidade e motor simulado); controles reais isolados em 1920/1280/1024/820/768/390/320 px, claro/escuro, sem transbordamento. SQL e motor entregues para instalação.
- [ ] Ativar no banco próprio e conferir recebimento real — depende de instalação e publicação pelo usuário.

## Painéis de indicadores no celular
- [x] Faixa deslizante com cartões coloridos (modelo da tela de Ofertas) aplicada: Dashboard inicial, Painel da Carteira, Painel de Condomínios, Obras, Dashboard de Atendimentos, Auditoria de cobrança, Board, Cobertura, DRE Gerencial e DRE de Ofertas.
- [x] Componente conferido isolado em 1920/1280/1024/820/768/390/320 px, temas claro e escuro, sem transbordamento.
- [x] Segunda leva, parte 1: Financeiro (pagar/receber/caixa), Reembolsos e Projetos.
- [x] Segunda leva, parte 2: Comissões, Relatório de KPIs, Abastecimentos, Atendimentos e Manutenções do condomínio (Relatório e Estoque) e Painel da Unidade. Comissões não foi vista no navegador: o usuário de teste não tem acesso à tela.
- [ ] Conferir as telas reais no celular após publicar — depende da sessão do usuário no banco próprio.

## Oferta — memória e comissões previstas
- [x] Uma memória principal; configuração separada das comissões, sem simular pessoas não informadas ou fundos desligados.
- [x] 30 testes passaram; controles reais isolados em 1920/1280/1024/820/768/390/320 px: memória única, beneficiário não informado/selecionado, fundo ligado/desligado e comissão paga não recriada. Compilação OK; DRE, extrato, painel pessoal, recebimentos, financeiro e scripts de liberação revisados por leitura, sem alteração de pagamentos ou parâmetros.
- [ ] Conferir escolhas e valores da Oferta real após publicação — depende do usuário no banco próprio.

## Oferta — parcelas de fornecedores terceirizados
- [x] Unificar espelhamento por serviço/fornecedor na prévia e geração financeira, preservando custo e datas.
- [x] 34 testes passaram; entrada de 40%, ajustes manuais, fornecedores distintos e modos próprios conferidos. Controles reais isolados e confirmação verificados com dados simulados em 1920/1280/1024/820/768/390/320 px, sem transbordamento; compilação OK.
- [ ] Conferir Oferta real após publicação — depende da sessão do usuário no banco próprio; títulos já lançados não serão alterados automaticamente.

## Manutenções — execução e diagnóstico de avisos
- [x] Manter execução aberta com status salvo e preservar checklist.
- [x] Resolver WhatsApp próprio/gestora vinculada, sem repetir envio incerto, e detalhar falhas.
- [x] Conferir início, conclusão única e diagnóstico por canal no navegador com dados simulados, incluindo celular.
- [ ] Conferir envio real e motivo do aviso anterior — depende de publicação e serviços do banco próprio do usuário.

## Manutenções — configurações por condomínio
- [x] Criar parâmetros protegidos, com padrões e preservação dos planos antigos.
- [x] Integrar configuração, orientação de serviço pontual e avisos sem conversão automática.
- [x] Testar regras, isolamento SQL e telas com respostas simuladas; script entregue para instalação.
- [ ] Aplicar script e conferir envio real — depende do usuário no banco próprio.

## Condomínios — gestão e avisos integrados
- [x] Unificar leitura de diretoria/contatos e salvar mandato sem retirar outros síndicos.
- [x] Exibir funções nas unidades e confirmar permissões salvas sem sobrescrever valores financeiros.
- [x] Avisar conclusão por WhatsApp/e-mail com deduplicação e falhas separadas da OS.
- [x] 64 testes passaram; SQL reaplicável e isolamento testados. Telas reais com dados simulados: cargos, financeiro salvo/falha, dois síndicos em desktop/celular e conclusão com e-mail apesar de WhatsApp indisponível. Script entregue.
- [ ] Aplicar script e validar contatos reais — depende do usuário no banco próprio.

## Assembleias — testes e procurações híbridas
- [x] Corrigir datas, antecedência, telão, tooltip, persistência do idioma e carregamento de acesso; ações principais traduzidas.
- [x] Integrar credenciamento antecipado e pela mesa, aprovação/revogação e votação por unidade; preservar votos e procurações legadas da mesa.
- [x] 60 testes passaram; script reaplicado em PostgreSQL de teste com RLS, aprovação, revogação, limites, voto individual/múltiplo e histórico. Telas reais isoladas testadas em 1280 e 390 px com respostas simuladas.
- [x] Adaptar consulta da empresa escolhida pelo Master a RPC exclusiva e testada, sem leitura direta ou fallback.
- [ ] Executar script unificado, publicar e validar assembleia real, idioma após novo login e entradas/saídas rápidas — depende do usuário no banco próprio.

## Ofuscar dados sensíveis no chat
- [x] Detectar e ofuscar e-mail, CPF, CNPJ, telefone, cartão e senha em função pura testada (21 testes).
- [x] Aviso na caixa de mensagem com Ofuscar/Desfazer; nota interna sem aviso; link protegido.
- [x] Texto completo guardado só para a equipe: tabela nova, RLS e script SQL entregue em Arquivos.
- [ ] Rodar atendeai-ofuscar-dados-chat.sql no banco próprio — depende do usuário.
- [ ] Conferir o aviso no chat com atendimento real — depende de sessão autorizada (credenciais de teste do repositório foram recusadas pelo login).

## Relatório da edição financeira
- [x] Visualizar campos atuais, rateio e série sem salvar; impressão no padrão existente.
- [x] Compilação OK; 20 testes de recorrência/rateio passaram; relatório real testado isoladamente em 1280 e 390 px com dados simulados, PDF A4 de 3 páginas e impressão sem outros relatórios.
- [ ] Validar o botão na edição de lançamentos reais — depende de sessão autorizada do banco próprio.

## Saída do sistema
- [x] Confirmar saída no menu e na escolha de acesso, preservando inscrição push e limpeza de dados protegidos.
- [x] 3 testes passaram; modal, cancelamento e saída verificados no navegador em 1280 e 440 px com dados simulados, sem desinscrever push.
- [ ] Confirmar recebimento real após sair no iPhone — depende do aparelho do usuário.

## Push — cores por tipo
- [x] Padronizar títulos na fila existente sem mudar destinatários, prioridade ou criar disparos.
- [x] 11 testes passaram: script reaplicável, cores sem duplicação e preservação de destinatários, prioridade e histórico; script entregue em Arquivos.
- [ ] Aplicar script e confirmar recebimento real no iPhone — depende do usuário no banco próprio.

## Rescisão por contratação
- [x] Corrigir leitura de etapa_ganha no SQL e testar bases sem a coluna; entregar versão corrigida.
- [x] Separar recorrência e vendas/pontuais na equipe e link do síndico; preservar parcelas e outros contratos no cálculo e no banco.
- [x] 29 testes de regras e SQL reaplicável; formulário público verificado em 1280, 390 e 320 px com dados simulados.
- [ ] Executar conectcon-rescisao-contratacoes.sql no banco próprio e validar cliente real — depende do usuário.

## Rescisão contratual + Diagnóstico de Encerramento
- [x] Aba "Contrato e Rescisão" no cliente, link do síndico, registro interno, efetivação no Contas a Receber; 10 testes das regras.
- [ ] Rodar supabase/sql/conectcon-rescisao-contratual.sql no banco próprio — depende do usuário.
- [ ] Testar com cliente real após o script (link do síndico e efetivação).

## Financeiro — layout do Relatório
- [x] Padronizar faixa de resumo e Relatório em Plano de Contas/Centros de Custo, mantendo filtros e impressão.
- [x] Compilação OK; estilos reais verificados em navegador isolado nas larguras 1280, 820, 390 e 320 px.
- [ ] Validar nas telas autenticadas com dados reais — depende de sessão autorizada do banco próprio.

## Atendimentos — texto com links
- [x] Preservar o texto do atendente ao mover o link para o botão Acesse, separar pontuação final e manter o texto original no envio alternativo.
- [x] 20 testes passaram, incluindo corpo enviado à Z-API simulada e regressão de reações; build OK.
- [ ] Confirmar recebimento no WhatsApp real — Atendimentos exige login no navegador de teste; depende de sessão autorizada e envio de teste após publicação.

## Fila fiscal — nova tentativa e documentos
- [x] Nova tentativa explícita com leitura do status salvo e sem reemitir notas autorizadas ou em processamento.
- [x] PDF no modal e XML disponível na fila, Notas Fiscais e Contas a Receber; XML exibido como texto seguro com download.
- [x] 31 testes aprovados; nova tentativa, PDF e XML/download verificados no computador e celular com dados simulados, sem erros; motor fiscal existente já fornece os links, sem SQL ou atualização externa.
- [ ] Validar documentos e emissão reais em /financeiro e /notas_fiscais — depende de sessão autorizada no banco próprio; nenhuma nota real foi emitida.

## Cobrança — envio direto
- [x] WhatsApp via motor existente e opção de e-mail no modal, sem abrir WhatsApp Web.
- [x] Registrar envios manuais sem interferir na régua automática e consultar auditoria por procedure.
- [x] Testar isolamento, duplicidade e confirmação de envio — 21 testes passaram; entregar atualização do motor e SQL em Files.
- [ ] Validar envio real — depende da instalação do SQL e atualização do motor no banco próprio.

## Cartões de crédito — ajuste atual
- [x] Substituir download de títulos por resumo mensal autorizado, sem fallback direto nem zeros em falhas.
- [x] Validar final de quatro dígitos e permitir importar cartões inativos sem alterar limite compartilhado.
- [x] Testar regressões SQL e cálculo do limite (32 testes aprovados; script reaplicado em PostgreSQL de teste).
- [ ] Validar valores e velocidade reais — depende de executar conectcon-cartoes-painel.sql no banco próprio e acesso autenticado.

## Sem select * — Ofertas e Kanban
- [x] Cadastros da tela de Ofertas (clientes, usuários, itens, unidades, marcas, empresas) e quadros/etapas do Kanban lidos por procedures.
- [x] Kanban carrega só os cartões das etapas do quadro aberto.
- [ ] Rodar supabase/sql/conectcon-ofertas-kanban-procedures.sql e publicar — aguarda o usuário.
- [x] Leituras nominais internas das Ofertas e Kanban migradas por consultaPorProcedure, sem leitura direta após falhas; gravações conservam as APIs atuais.
- [x] Leituras nominais de Financeiro, Condomínios e Cadastros migradas nesta etapa; instalação e conferência no banco real continuam necessárias.

## Documentos oficiais — biblioteca completa
- [x] Categorias laterais, seleção pesquisável, gerenciamento sem duplicidade por acentos e edição completa.
- [x] Visualização no modal compartilhado e seleção múltipla preservada nos atendimentos.
- [ ] Validar persistência real — aguarda execução do SQL complementar no banco próprio e sessão autenticada.

## Suporte — correções atuais
- [x] Corrigir encerramento persistido, retirada da lista ativa e transferência para etapa humana.
- [x] Corrigir continuidade de menus dinâmicos e impedir que opção de unidade seja consumida como avaliação; 26 testes aprovados.
- [x] Exibir data e hora nas mensagens.
- [x] Biblioteca de documentos oficiais por categoria e seleção múltipla pelo clips dourado.
- [x] Entregar SQL reaplicável em Files; executado três vezes em PostgreSQL local sem alterar o histórico.
- [ ] Validar fluxos reais de suporte e biblioteca — aguarda execução do SQL e publicação; /atendimentos e /documentos redirecionaram ao login externo.

## Produtos e Serviços — pesquisa
- [x] Criar procedure com filtros, paginação, índices e autorização do catálogo compartilhado.
- [x] Conectar listagem e relatórios, preservando edição e atualização após salvar.
- [x] Testar e entregar SQL para execução no banco próprio — 26 testes passaram, build OK.
- [ ] Validar desempenho e resultados reais em Produtos e Serviços — aguarda executar o SQL no banco próprio; acesso à tela redirecionou ao login.

## KPIs da carteira migrada
- [x] Ler mensalidades por procedure com escopo de empresa, sem criar Ofertas e sem somar meses diferentes no MRR.
- [x] Atualizar explicações, ticket por cliente e LTV estimado; churn indisponível sem cancelamentos confirmados.
- [x] Validar cálculos (10 testes e build OK); entregar SQL em Files. Acesso ao Cockpit redirecionou ao login.
- [ ] Validar valores reais — depende da execução do SQL no banco próprio e identificação das mensalidades.

## Financeiro da administradora e condomínios
- [x] Alternar a entidade financeira sem trocar o usuário, perfil ou contexto global do ERP; recriar formulários ao trocar entidade.
- [x] Entregar SQL com vínculo financeiro por condomínio e acesso limitado à administradora atual, sem duplicar CNPJ nem mover títulos.
- [x] Testar isolamento de seleção, permissões, gravação/leitura e bloqueio após transferência: 35 testes passaram; SQL reaplicável testado em PostgreSQL local.
- [ ] Validar lançamentos reais de duas administradoras — depende da aplicação do SQL no banco próprio.

## Recuperação de senha
- [x] Validar o link antes de permitir nova senha e preservar a sessão de recuperação durante atualizações — 6 testes passaram; links inválidos e retorno ao login verificados no computador e celular.
- [ ] Testar o fluxo real pelo e-mail — sessão do banco externo indisponível nesta execução.

## Régua de Ofertas e WhatsApp
- [x] Configurar etapas e templates próprios com e-mail no padrão de cobrança.
- [x] Entregar envio agendado, interrupção por situação e histórico sem duplicidade.
- [x] Verificar WhatsApp nos campos de telefone e implementar consulta em lote dos cadastros autorizados.
- [ ] Ativar e consultar cadastros reais — depende de executar o SQL, atualizar cobranca-regua e publicar no banco próprio; sem sessão autenticada nesta execução.

## Ajuste atual
- [x] Corrigir salvamento dos itens da revisão da Oferta sem restaurar exclusões nem abrir todas as linhas; 10 testes passaram.
- [ ] Validar edição e exclusão na Rev. 2 com dados reais — acesso autenticado ao banco próprio indisponível nesta execução.
- [x] Inspecionar script e tela de Funções; entregar consulta somente leitura para diagnosticar ausência do DRE sem alterar permissões.
- [x] Confirmar causa no diagnóstico: agrupador com caminho vazio e DRE sem pai; entregar SQL v2 somente para corrigir o vínculo, preservando permissões.
- [ ] Validar DRE dentro de Relatórios no banco próprio — aguarda execução do SQL v2 e atualização da tela pelo usuário; acesso autenticado indisponível.
- [x] Financeiro: períodos futuros de 30/120 dias e 12 meses; saldos bancários e total em receber, pagar e caixa (16 testes passaram).
- [ ] Validar saldos reais e disposição das três abas no Financeiro — acesso autenticado ao banco próprio indisponível nesta execução.
- [x] Avisos de projetos: preservar exclusões individuais e Limpar entre atualizações e recargas, com testes de regressão.
- [x] Situação das Ofertas usa as cores das etapas vinculadas na listagem e no formulário.
- [x] Cores por etapa e configuração do Kanban em painel lateral com campos organizados; seleção e dimensões verificadas com dados demonstrativos.
- [x] Padronizar dimensões dos painéis laterais de cadastro: 60% desktop, 100% tablet/celular.
- [x] Entregar SQL da cor e validar alterações.
- [ ] Habilitar persistência das cores no banco próprio — aguarda execução pelo usuário de atendeai-kanban-cores.sql.

## Concluído
- [x] Módulo de Orçamentos (/orcamentos): tabelas `orcamentos` + `orcamento_itens`, numeração automática #ano-seq, situação com cores, itens com memória de cálculo (custo, imposto, lucro), desconto R$/%, frete, adicionais e total líquido. (Aguarda o usuário rodar `atendeai-orcamentos.sql` e liberar a função /orcamentos ao perfil.)

## Em andamento
- [x] Orçamentos: observações complementares da nota fiscal, forma de pagamento + parcelamento automático, edição respeitando permissões do menu e visualização/PDF para o cliente.
- [x] Orçamentos: exibir logo, nome, CNPJ, endereço e telefone da empresa no PDF; marca nos itens do formulário e do PDF.
- [x] Orçamentos: itens em tabela compacta com "Adicionar item" ao final, botão Salvar item e Cancelar edição (descarta a linha nova ou restaura os valores anteriores).

## Próximos
- [x] Duplicar orçamento (gera novo número com os mesmos itens).
- [x] Filtro de Kanban por usuário — descartado (busca já cobre).
- [ ] Tela de Atendimentos (chat estilo WhatsApp Web).

- [x] Dashboard por perfil (Meu trabalho, Projetos, Comercial, Compras, Atendimento) + aviso WhatsApp ao atribuir tarefa/atividade. (Aguarda `atendeai-dashboard-eventos.sql`.)

- [x] Fluxos: motor de execução no WhatsApp (aguarda atendeai-fluxos-motor.sql e "Ativar recebimento"); widget do site pendente
- [x] Fluxos: base de conhecimento + nó de IA (já existia)
- [x] Fluxos: chat do site atendido pelo fluxo escolhido na instância (triagem ligável; aguarda conectcon-widget-fluxos.sql)
- [x] Planner Etapa 2: barra lateral com Criar, agendas unificadas, visão de Tarefas

- [x] Manutenções Fase 2: relatório público /os/token, assinatura e aviso WhatsApp (aguarda atendeai-manutencoes-fase2.sql)
- [x] Manutenções Fase 3: cadastro de ativos, preventivas recorrentes e QR Code (atendeai-manutencoes-fase3.sql)
- Financeiro: cadastro rápido de fornecedor/cliente, categorias no formulário, centro de custo em árvore
- [x] Financeiro: escolha do alcance ao editar novas séries manuais, com gravação atômica e testes.
- [ ] Ativar e testar edição recorrente com dados reais — aguarda usuário executar atendeai-financeiro-edicao-recorrente.sql no banco próprio.
- [x] Contas a Pagar: fatura de cartão agrupada (pai) com itens expansíveis (filhos) + modal

## CRM
- [x] Fase 1: origem do lead, motivo de perda, próxima ação no card
- [x] Fase 2a: linha do tempo da Oferta (notas + mudanças automáticas)
- [x] Fase 2b: captação de leads + roleta de vendedores
- [x] Fase 3: metas por vendedor, forecast ponderado, relatório de perdas
- [x] /funcoes: só perfis e permissões da empresa ativa.

## Condomínios — unidade completa
- [x] Moradores em Usuários (e-mail obrigatório), liberar/revogar acesso, proprietário x inquilino, prestadores, veículos com placa, pets, documentos, emergência, menu lateral, vagas privativas e sorteio auditável.
- [ ] Ativar no banco próprio — aguarda executar atendeai-condominios-unidades-completo.sql e liberar as 3 funções aos perfis.
- [ ] Consulta automática de placa — aguarda token do provedor (PLACA_API_TOKEN).

## Espaços & Reservas
- [x] Etapa 1: script do banco (conectcon-espacos-reservas.sql)
- [x] Etapa 2: motor de regras + testes (src/lib/cond-reservas.ts)
- [x] Etapa 3a: Regras de agendamento (horários, unidades, outros espaços, feriados, trava amarela)
- [ ] Etapa 3b: Gerenciar agendamentos (aprovação, reservar por terceiro) e Meus agendamentos — aguarda script rodado
- [ ] Etapa 4: fluxo do morador (calendário, aceite, convidados, lista de espera)

## Suporte — seleção de unidade e fila humana
- [x] Corrigir leitura de variáveis JSON e encaminhamento para quadro/etapa com gravação de campos em lote.
- [x] Validar regressões (37 testes e build OK) e entregar SQL para ativação no banco próprio.
- [ ] Validar no WhatsApp real — aguarda executar o SQL complementar e publicar a aplicação.

## Atendimentos — tela só por procedures
- [x] Lista e cadastros da tela em duas procedures (fn_atendimentos_painel_v2, fn_atendimentos_apoio); teste PGlite aprovado.
- [ ] Validar velocidade real — aguarda rodar conectcon-atendimentos-tela-procedures.sql e publicar.
- [x] Resto dos Atendimentos (conversa, avisos, bloqueios, pesquisa, checklists, oferta no chat, relatório) por procedures.
- [x] Selects explícitos e implícitos em src substituídos por projeções nominais; leituras restantes mapeadas usam procedures. Scripts SQL históricos e motores externos não foram reescritos integralmente.

## Notas fiscais por Oferta e Contas a Receber
- [x] Unificar prévia e rascunhos por origem; ações individuais e em lote, status financeiro.
- [x] Proteger criação/emissão contra duplicidade, conciliar a régua e preservar títulos/boletos.
- [x] Testar regras e SQL (56 testes); entregar atualização fiscal e SQL para o banco próprio.
- [ ] Validar emissão autorizada real — depende de instalar SQL/atualização fiscal e autorização do usuário para emissão; a sessão de teste de síndico redireciona a tela fiscal para Condomínios.

## Notas fiscais — atualização e fila
- [x] Atualizar Notas Fiscais e os selos do recebível após exclusão, criação e mudança de status.
- [x] Fila fiscal compartilhada entre telas, com progresso, consulta de autorização, pausa e erros individuais, sem reemitir boletos.
- [x] 21 testes aprovados; fila isolada verificada no computador/celular com navegação, pausa, retomada e respostas simuladas de autorização/rejeição; sem erros de execução. Execução depende de manter o aplicativo aberto.
- [ ] Validar exclusão e emissão em lote com dados reais no Financeiro — sessão autorizada do banco próprio indisponível; nenhuma nota real foi emitida nesta execução.

## Reembolsos — escolha de categoria
- [x] Iniciar sem despesas e unificar inclusão por categoria, incluindo quilometragem.
- [x] Validar inclusão, exclusão de todas as linhas, recriação, troca de categoria e cálculo de KM em 1280, 390 e 320 px, com formulário real isolado; 19 testes de regras existentes passaram.

## Reembolsos — KM das Configurações
- [x] Usar valor da empresa atualizado, somente leitura; não salvar quilometragem sem configuração disponível.
- [x] Testar carregamento tardio, campo não editável e cálculo de 411 km em 1280/390/320 px, com formulário real isolado; 15 testes passaram e build OK.
- [ ] Confirmar valor salvo no banco próprio — depende de acesso autorizado e script de KM instalado.

## Reembolsos — prestação de contas consolidada
- [x] Gravar cabeçalho e itens em um único reembolso; edição e comprovantes completos.
- [x] Aprovação atômica sem duplicidade; unir pendentes explicitamente escolhidos.
- [x] 25 testes aprovados; SQL reaplicado em PostgreSQL de teste com RLS, união, aprovação repetida, rollback, proteção de títulos e parcelas. Formulário, listagem, união e aprovação verificados em 1280/390/320 px com respostas simuladas; script entregue.
- [ ] Instalar SQL e conferir a viagem real — depende do banco próprio do usuário.

## Cobertura — períodos e cards
- [x] Padronizar presets mensais e navegação, preservando datas exatas pontuais.
- [x] Fazer cards refletirem o último mês do período processado.
- [x] Testar regras e validar apresentação em 1280, 390 e 320 px com tela isolada e dados simulados; 17 testes passaram.
- [ ] Conferir os valores na sessão real — depende de acesso autorizado ao banco próprio; login de teste recusado na validação anterior.

## Perfis de acesso por empresa
- [x] Rotina do banco: perfis da ConectCon preservados, modelos do sistema, cópias por empresa e trava de permissões.
- [x] Síndico, Conselho, Portaria e Morador também como modelos, com cópia por condomínio gerida pela empresa responsável.
- [x] Telas: importar perfis padrão, escolher o condomínio e mostrar situação e vertical; 27 testes e telas conferidas com dados simulados em 1280, 390 e 320 px.
- [ ] Rodar o script no banco real — depende do usuário.

## Planos — catálogo único e página inicial
- [x] Remover telas e tabelas do cadastro antigo de planos e assinaturas (script entregue).
- [x] Página inicial: mostra os serviços recorrentes que o Master marcar como "Mostrar no site" (script conectcon-planos-site.sql entregue).
- [ ] Rodar os scripts conectcon-planos-legado-remover.sql e conectcon-planos-site.sql — depende do usuário no banco próprio.
- [ ] Contratação e efetivação do acesso por plano — aguarda o usuário decidir seguir.

## Pix pelo banco em Contas a Pagar
- [x] Mostrar o crédito do fornecedor na edição da conta a pagar, conforme a forma de pagamento.
- [x] Envio e acompanhamento de Pix pelo Inter: regra no banco, função banco-cobranca v3 e tela; 18 testes e conferência no navegador com banco simulado.
- [ ] Rodar conectcon-pix-envio.sql, publicar a função banco-cobranca v3 e habilitar o escopo de Pagamento Pix no Inter — depende do usuário.
- [ ] Conferir um Pix real de valor baixo — depende do passo acima.

## Boleto pelo banco em Contas a Pagar
- [x] Linha digitável na conta a pagar: conferência dos dígitos, valor e vencimento do boleto e leitura do PDF.
- [x] Pagamento de boleto pelo Inter com as mesmas travas do Pix (um pagamento em andamento por título); função banco-cobranca v4 e script atualizado; 37 testes e conferência no navegador com banco simulado.
- [x] Inbox DDA sem a sincronização que o Inter recusa; orientação para importar o arquivo.
- [ ] Rodar de novo conectcon-pix-envio.sql, publicar banco-cobranca v4 e habilitar pagamento de boletos no Inter — depende do usuário.
- [ ] Conferir um boleto real de valor baixo — depende do passo acima.
- [ ] Leitura de boleto por foto ou PDF escaneado — aguarda o usuário decidir.

## Códigos externos no editor
- [x] Reunir os scripts SQL e códigos externos disponíveis em Files na pasta supabase, incluindo banco-cobranca-v3.ts.
- [x] Preservar os arquivos existentes, arquivar versões conflitantes e documentar que os scripts históricos não devem ser executados em lote.

## Pix parcial pelo banco
- [x] Permitir valor parcial com validação no banco e compatibilidade segura com versões antigas.
- [x] Ajustar confirmação e acompanhamento; 41 testes passaram, SQL reaplicável, função validada com Deno e telas com banco simulado em 1280/390/320 px.
- [ ] Instalar SQL atualizado, publicar banco-cobranca v5 e conferir Pix real — depende do usuário no banco próprio.

## Registrar pagamento — entrada única
- [x] Reunir Pix/boleto em Registrar pagamento, manter baixa manual explícita e leitura do PDF por controle nativo acessível.
- [x] 42 testes passaram; PDF abre e lê, confirmação/cancelamento, Pix parcial, baixa manual e retomada protegida conferidos com banco simulado em 1280/390/320 px.
- [ ] Conferir pagamento real após publicação — depende do usuário e da integração Inter instalada.

## Perfil gestor nas Ofertas
- [x] Chave de gestor no Perfil de Acesso; perfis atuais começam como gestor, novos nascem desligados.
- [x] Trava no banco para lista, Kanban e relatórios; filtro e campo de vendedor adaptados na tela.
- [ ] Rodar conectcon-perfil-gestor.sql no banco próprio e desligar a chave dos perfis de analista — depende do usuário.
- [ ] Painel da Carteira de Clientes: fechar onde a tela fica e quais serviços viram coluna — depende do usuário.

## Perfil gestor em Comissões e Reembolsos
- [x] Comissões: quem não é gestor vê só o próprio extrato, sem pagar, excluir, Recebimentos nem Configuração; trava no banco.
- [x] Reembolsos: quem não é gestor vê, lança e edita só os próprios; aprovar e reprovar só o gestor; cartões corporativos só os dele.
- [x] 20 testes passaram (banco de teste) e telas conferidas como analista e gestor em 1280/390/320 px com banco simulado.
- [ ] Rodar conectcon-perfil-gestor.sql e depois conectcon-perfil-gestor-comissoes-reembolsos.sql no banco próprio — depende do usuário.
- [x] Perfil gestor em relatórios (tela e banco), Atendimentos, Projetos/Tarefas, Cotações e SDR (aguarda conectcon-perfil-gestor-financeiro-sdr.sql).
- [x] Planner: colaborador acompanha suas tarefas e compromissos; gestor acompanha a equipe. Script e testes entregues.

## Painel da Carteira (Clientes e Fornecedores)
- [x] Banco: serviços que viram coluna (só Master), carteira por empresa/revendedor e demandas de Oferta; 9 testes.
- [x] Tela: aba Painel da Carteira (matriz, classificação, ⓘ, laudo) e fila de demandas; Oferta abre preenchida sem salvar.
- [x] Chave "Painel da Carteira" no cadastro do serviço recorrente (não conferida no navegador).
- [x] Ajustes: classificação em coluna própria com filtro, plano em lista com o ativo selecionado e (i) com a descrição dos serviços.
- [ ] Rodar de novo conectcon-painel-carteira.sql para as descrições aparecerem — depende do usuário no banco próprio.
- [x] Conferido em 1280, 390 e 320 px com dados simulados, como revendedor e como fornecedora.
- [ ] Rodar conectcon-painel-carteira.sql, marcar os serviços e validar com um revendedor real — depende do usuário.
- [ ] Definir: clique em serviço já contratado (desativação) e prazo de laudo vencido — depende do usuário.

## Painel da Carteira — empresa ativa
- [x] Isolar painel, demandas e ações pela empresa selecionada, com autorização no banco.
- [x] 23 testes passaram; troca ConectCon/GK/Zipp, plano preservado e pedido/demandas isolados conferidos em 1280, 390 e 320 px com dados simulados; script entregue para instalação.
- [ ] Instalar script atualizado e conferir carteiras reais — depende do usuário no banco próprio.

## Painel da Carteira — layout adaptável
- [x] Limitar largura do cliente, distribuir espaço entre serviços e preservar palavras inteiras nos cabeçalhos.
- [x] Plano como etiqueta compacta na cor cadastrada, mantendo seleção e regras de contratação.
- [x] Conferir no navegador em 1920, 1440, 1280, 1024, 820, 768, 390 e 320 px com dados simulados, sem transbordamento da página.

## Condomínios — canais de envio e link de acesso por WhatsApp
- [x] Link de criar/trocar senha da unidade vai por WhatsApp (e-mail só sem celular ou por escolha após falha), pelo motor cobranca-regua v23.
- [x] Meu Condomínio → Canais de envio: WhatsApp e e-mail próprios, com a situação de quem envia; em branco usa administradora e depois a empresa acima.
- [x] Avisos, chamados e estoque do condomínio seguem a mesma ordem de WhatsApp.
- [ ] Ativar e testar com envio real — aguarda rodar conectcon-condominios-canais-envio.sql e publicar a função cobranca-regua v23 no banco próprio.

## Contas a Pagar — boleto vencido pelo banco
- [x] Valor a pagar editável no boleto (juros e multa, ou desconto), com o mínimo informado pelo banco oferecido após a recusa.
- [x] Banco de dados e motor bancário versão 6 entregues; 35 testes e tela conferida em 1280 e 390 px com o banco simulado.
- [ ] Rodar conectcon-pix-envio-v6.sql e publicar a função banco-cobranca versão 6 — depende do usuário no banco próprio.

## Botão Atualizar nas grades
- [x] Botão Atualizar em toda grade principal: recarrega os dados da tela sem recarregar a página nem perder filtros.
- [x] Contas a Pagar: Atualizar confere no banco os Pix e boletos em andamento e mostra o que foi confirmado; 21 testes e tela conferida em 1280 e 390 px com o banco simulado.
- [ ] Conferir com pagamento real aprovado no aplicativo do Inter — depende do usuário.

## Contas de Oferta — quadro de parcelas e ajuste pela Oferta
- [x] Quadro de parcelas (valor, vencimento, situação, total e quitado) nas contas vindas de Oferta.
- [x] "Ajustar pela Oferta": parcelas em aberto recebem o valor e os itens da Oferta; a diferença das recebidas vira conta complementar sem nota.
- [x] 10 testes e tela conferida em 1280 e 390 px com os números da #2026-0007 simulados.
- [ ] Publicar e usar o ajuste na Oferta #2026-0007 real — depende do usuário.

## Precificação de serviços
- [x] Janela "Precificar serviço" no cadastro: hora técnica, estrutura rateada, despesas do serviço, imposto, comissão, taxa bancária, inadimplência e margem; mostra preço mínimo, preço ideal e a margem num preço de mercado.
- [x] Média das despesas fixas pagas nos últimos 3 meses fechados vinda do Financeiro (sem a folha) — não conferida no navegador.
- [x] Perfis de custo por cargo/equipe guardados por empresa, só para gestores e Master; 34 testes e tela conferida em 1280, 390 e 320 px com dados simulados.
- [ ] Rodar conectcon-precificacao-perfis.sql e publicar — depende do usuário no banco próprio.

## Atendimento — nome no atendimento
- [x] Campo opcional "Nome no atendimento" com (i) em Colaboradores e Meus Dados; em branco usa o nome.
- [x] Cliente vê esse nome nas mensagens de WhatsApp, aviso de espera, chamadas e respostas dos chamados do condomínio; notas internas e relatórios mantêm o nome real.
- [ ] Rodar conectcon-usuarios-nome-atendimento.sql e publicar — depende do usuário no banco próprio (o campo só aparece depois do script).
