# Códigos do Supabase próprio

Esta pasta reúne os scripts SQL e códigos externos disponíveis no projeto e em Files. Copiar estes arquivos **não executa SQL nem publica funções**.

## Onde encontrar

- `sql/`: scripts SQL. Inclui scripts históricos; não execute todos em lote nem em ordem alfabética. Use somente os scripts indicados para cada instalação ou atualização.
- `external/`: códigos das Edge Functions para publicação no Supabase próprio, fora do aplicativo web. As versões anteriores permanecem disponíveis para consulta.
- `archive/files/`: cópias de Files que diferem de um arquivo de mesmo nome já existente no projeto. Os arquivos existentes foram preservados; nenhuma versão conflitante foi escolhida automaticamente.

## Pagamento Pix pelo Inter

1. Script: `sql/conectcon-pix-envio.sql`.
2. Código: `external/banco-cobranca-v5.ts` (Pix integral/parcial e pagamento de boleto; v3/v4 ficam como histórico).
3. Nome da função a atualizar: `banco-cobranca` (sem o sufixo da versão).

O mesmo código está em `edge-function-banco-cobranca_v5/index.ts` em Files. A ativação depende de rodar `sql/conectcon-pix-envio.sql`, publicar a função e autorizar Pagamento Pix e pagamento de boletos na integração do Inter. Nenhum pagamento é enviado por esta organização de arquivos.

## Versões conflitantes preservadas

As cópias de Files abaixo ficaram em `archive/files/`, sem substituir as do projeto:

- `sql/conectcon-espacos-reservas.sql`
- `sql/conectcon-kpis-recorrencia-recebiveis.sql`
- `sql/conectcon-notas-recebiveis.sql`
- `sql/conectcon-rescisao-contratacoes.sql`
- `external/cobranca-regua-v21.ts`

O arquivo `external/cobranca-regua-original.ts` é a cópia histórica da antiga pasta de Files, não uma indicação de versão atual. Os arquivos sem sufixo de versão também foram preservados conforme suas fontes, sem presumir que sejam a versão a publicar.
## Atualização para Pix parcial
Rode novamente `sql/conectcon-pix-envio.sql` e publique `external/banco-cobranca-v5.ts` na função `banco-cobranca`. A nova reserva tem nome próprio, valida o valor contra o saldo salvo e não retorna ao Pix integral se faltar instalação. Pagamento de boleto não muda.

## Avisos comerciais da Carteira
Rode `sql/conectcon-carteira-avisos.sql` após o script base do Painel da Carteira. Atualize a função `cobranca-regua` com `external/cobranca-regua-v22.ts` (base v21 do projeto, preservando o ajuste de IBGE). Habilite pg_net e pg_cron para despacho e recuperação. Depois de publicar o app, na empresa fornecedora abra Painel da Carteira → Avisos de demandas, selecione os gestores e ligue os canais desejados. Somente novas demandas geram avisos; canais começam desligados. “Aceito pelo serviço” não comprova entrega; envio incerto nunca é repetido automaticamente.

## Reembolsos — datas de pagamento na lista
Rode `sql/conectcon-reembolsos-pagamentos.sql` após `atendeai-reembolsos-consolidado.sql` (e, se usado, o script do perfil gestor). Ele só cria a consulta `fn_reembolsos_pagamentos`: quem lançou o reembolso passa a ver vencimento, situação e favorecido das próprias contas mesmo sem acesso ao Financeiro; gestor vê a empresa e o Master a empresa escolhida no topo. Sem o script, a tela usa a leitura já existente de Contas a Pagar.

## Central de contratos do cliente
Rode `sql/conectcon-contratos-central.sql` depois dos scripts de rescisão (`conectcon-rescisao-contratual.sql` e `conectcon-rescisao-contratacoes.sql`). Ele cria os serviços do contrato anterior ao sistema, o PDF por contratação (pasta privada `contratos-clientes`, só PDF, até 20 MB) e faz o Painel da Carteira contar esses serviços como contratados até a rescisão. Não gera nem altera cobranças. Sem o script, a aba Contrato e Rescisão continua funcionando como antes e avisa que os serviços e o PDF dependem dele.

Rode `sql/conectcon-manutencoes-tecnico-prestadora.sql` depois dos scripts de manutenções (`atendeai-manutencoes.sql`, `-fase2`, `-fase3`), de `atendeai-condominios-manutencoes.sql` e de `atendeai-condominios-gestao-unificada.sql`. Ele separa o técnico que executa de quem registrou a ordem ou o plano (gravado pelo banco), e faz a ordem que a prestadora abre para um cliente condomínio aparecer em Condomínios → Manutenções como "Realizada por", só para consulta. Sem o script, as telas funcionam como antes: o técnico do condomínio não é salvo (a tela avisa) e as ordens da prestadora não aparecem no condomínio.
