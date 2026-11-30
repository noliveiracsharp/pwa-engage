# Financeiro: atacar a lentidão real (abas mantidas)

As abas continuam como estão. O foco é nas consultas lentas medidas no Financeiro.

## 1. Medir de novo (primeiro passo)
- Confirmar que os scripts `conectcon-performance-financeiro-avisos.sql` e `conectcon-cartoes-painel.sql` foram rodados.
- Abrir o Financeiro com o usuário de teste e medir cada consulta. Assim sabemos o que ainda passa de 1 segundo.

## 2. Consultas globais que estouram o tempo
Elas disparam em qualquer tela e travam o banco para o Financeiro:
- Avisos de projetos, grupos do chat interno e Atendimentos (timeout de 8s).
- Criar procedures SECURITY DEFINER enxutas, com escopo de empresa e só as colunas usadas, para substituir as leituras genéricas `fn_lista_*` (que passam pelas regras de segurança linha a linha).

## 3. Tabelas de apoio do Financeiro
- Plano de contas (~8s), parceiros (~5s), centros de custo (~5s).
- Procedures próprias que retornam só id/nome/código para os selects.
- Cache de 5 minutos no navegador para não buscar de novo a cada troca de aba.

## 4. Menos requisições ao abrir a tela
- Adiar consultas do cabeçalho e de avisos para depois que a tela principal carregar.
- Meta: Contas a Receber completo em menos de 2 segundos.

## Detalhes técnicos
- Novo script `supabase/sql/conectcon-performance-apoio-globais.sql` com as procedures e os índices.
- Sem `select *` (regra permanente); fallback mantido só até o script rodar.
- Medição antes/depois com Playwright (tempo por requisição).
