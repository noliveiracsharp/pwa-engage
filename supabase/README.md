# Códigos do Supabase próprio

Esta pasta reúne os scripts SQL e códigos externos disponíveis no projeto e em Files. Copiar estes arquivos **não executa SQL nem publica funções**.

## Onde encontrar

- `sql/`: scripts SQL. Inclui scripts históricos; não execute todos em lote nem em ordem alfabética. Use somente os scripts indicados para cada instalação ou atualização.
- `external/`: códigos das Edge Functions para publicação no Supabase próprio, fora do aplicativo web. As versões anteriores permanecem disponíveis para consulta.
- `archive/files/`: cópias de Files que diferem de um arquivo de mesmo nome já existente no projeto. Os arquivos existentes foram preservados; nenhuma versão conflitante foi escolhida automaticamente.

## Pagamento Pix pelo Inter

1. Script: `sql/conectcon-pix-envio.sql`.
2. Código: `external/banco-cobranca-v3.ts`.
3. Nome da função a atualizar: `banco-cobranca` (sem o sufixo da versão).

O código foi copiado de `edge-function-banco-cobranca_v3/index.ts` em Files, sem alterações. A ativação depende da instalação do SQL, publicação da função e autorização de Pagamento Pix na integração do Inter. Nenhum pagamento é enviado por esta organização de arquivos.

## Versões conflitantes preservadas

As cópias de Files abaixo ficaram em `archive/files/`, sem substituir as do projeto:

- `sql/conectcon-espacos-reservas.sql`
- `sql/conectcon-kpis-recorrencia-recebiveis.sql`
- `sql/conectcon-notas-recebiveis.sql`
- `sql/conectcon-rescisao-contratacoes.sql`
- `external/cobranca-regua-v21.ts`

O arquivo `external/cobranca-regua-original.ts` é a cópia histórica da antiga pasta de Files, não uma indicação de versão atual. Os arquivos sem sufixo de versão também foram preservados conforme suas fontes, sem presumir que sejam a versão a publicar.