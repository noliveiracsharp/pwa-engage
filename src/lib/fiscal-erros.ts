export type InterpretacaoFiscal = { titulo: string; explicacao: string; passos: string[]; conhecida: boolean };
// Orientações locais: nunca executam correções ou inferem o estado real do cadastro.
// Referência: https://focusnfe.com.br/guides/problemas-nfe/
export function interpretarErroFiscal(mensagem: string): InterpretacaoFiscal {
  const texto = mensagem.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const resultado = (titulo: string, explicacao: string, passos: string[]): InterpretacaoFiscal => ({ titulo, explicacao, passos, conhecida: true });
  if (/nao contribuinte.*consumidor final/.test(texto)) return resultado('Não contribuinte e consumidor final',
    'A rejeição indica que o destinatário foi informado como não contribuinte de ICMS, mas a venda não foi marcada como destinada a consumidor final. Um CNPJ também pode ser consumidor final.',
    ['Confira se o destinatário realmente possui Inscrição Estadual. Não invente uma inscrição para contornar a rejeição.', 'Se não possui IE, o emissor deve enviar a operação como consumidor final. Atualize o emissor corrigido antes de tentar novamente.']);
  if (/duplicidade.*nf-?e/.test(texto)) return resultado('Possível nota já existente',
    'A SEFAZ informa uma NF-e já existente. Isso não comprova que a nota é desta venda nem que a numeração do sistema está atrasada.',
    ['Consulte a chave de acesso informada na rejeição e compare emitente, série, número, ambiente e destinatário com esta venda.', 'Confira no Focus NFe e com a contabilidade as notas existentes antes de ajustar a sequência. Não exclua e reemita repetidamente nem troque de série sem verificar.']);
  if (/certificado/.test(texto)) return resultado('Verificar certificado digital',
    'A mensagem aponta um problema relacionado ao certificado digital. A causa específica depende do detalhe devolvido pelo serviço.',
    ['Confira validade, CNPJ e instalação do certificado no Focus NFe.', 'Após regularizar, consulte a situação da nota antes de tentar emitir novamente.']);
  if (/\bncm\b/.test(texto)) return resultado('Verificar classificação NCM',
    'A mensagem indica uma inconsistência envolvendo NCM. Não é possível definir o código correto apenas pela rejeição.',
    ['Identifique o item mencionado na mensagem e confira o NCM no cadastro do produto e na prévia.', 'Valide o código vigente e sua adequação com a contabilidade. Uma sugestão de IA precisa de revisão.']);
  if (/\bcfop\b|\bcsosn\b|\bcst\b/.test(texto)) return resultado('Verificar operação e tributação',
    'A mensagem aponta incompatibilidade nos códigos fiscais ou na operação. Os códigos dependem do regime e da natureza da venda.',
    ['Confira o item e os códigos citados na rejeição, incluindo operação interna/interestadual e regime tributário.', 'Valide com a contabilidade antes de alterar CFOP, CST ou CSOSN. Não há um código universal para resolver todas as rejeições.']);
  if (/inscricao estadual|\bie\b/.test(texto)) return resultado('Verificar Inscrição Estadual',
    'A mensagem aponta problema na inscrição ou na condição de contribuinte. Ter CNPJ não significa necessariamente ser contribuinte de ICMS.',
    ['Confira os dados do destinatário e a condição de contribuinte no cadastro oficial.', 'Corrija apenas informações confirmadas. Não preencha ISENTO ou uma inscrição fictícia para contornar o erro.']);
  if (/cep|logradouro|municipio|endereco/.test(texto)) return resultado('Verificar endereço',
    'A mensagem aponta inconsistência no endereço. Pode envolver emitente ou destinatário; confira qual deles o erro menciona.',
    ['Confira CEP, município, UF, logradouro, bairro e número do cadastro mencionado.', 'Revise a prévia após corrigir os dados confirmados.']);
  if (/timeout|tempo.*esgot|indisponivel|comunicacao|conexao/.test(texto)) return resultado('Resposta de emissão incerta',
    'Uma falha de comunicação não comprova que a nota foi rejeitada. Ela pode ter sido recebida e ainda estar em processamento.',
    ['Consulte o status da nota no sistema e no Focus NFe antes de qualquer novo envio.', 'Não exclua a nota nem repita automaticamente a emissão enquanto houver dúvida sobre a autorização.']);
  return { titulo: 'Mensagem ainda não catalogada', explicacao: 'Não foi possível identificar uma orientação específica com segurança. A mensagem original deve ser analisada antes de alterar dados fiscais.', passos: ['Consulte a situação atual no Focus NFe e preserve a mensagem completa.', 'Confira o detalhe com a contabilidade ou a documentação do serviço fiscal. Não exclua nem reemita automaticamente.'], conhecida: false };
}
