import { describe, expect, it } from 'vitest';
import { interpretarErroFiscal } from './fiscal-erros';
describe('interpretação segura de erros fiscais', () => {
  it.each([
    ['Rejeição: Operação com não contribuinte deve indicar operação com consumidor final', 'Não contribuinte e consumidor final'],
    ['Rejeição: Duplicidade de NF-e com diferença na Chave de Acesso', 'Possível nota já existente'],
    ['Certificado digital vencido', 'Verificar certificado digital'],
    ['NCM inválido [nItem: 2]', 'Verificar classificação NCM'],
    ['CFOP incompatível com CST', 'Verificar operação e tributação'],
    ['Inscrição Estadual inválida', 'Verificar Inscrição Estadual'],
    ['CEP do destinatário inválido', 'Verificar endereço'],
    ['Timeout ao transmitir', 'Resposta de emissão incerta'],
  ])('interpreta %s', (mensagem, titulo) => {
    expect(interpretarErroFiscal(mensagem)).toMatchObject({titulo, conhecida:true});
  });
  it('não inventa causa para mensagem desconhecida ou vazia', () => {
    for (const mensagem of ['', 'Falha 999 desconhecida']) expect(interpretarErroFiscal(mensagem).conhecida).toBe(false);
  });
  it('duplicidade exige conferir antes de mudar sequência', () => {
    expect(interpretarErroFiscal('Duplicidade de NF-e').passos.join(' ')).toContain('antes de ajustar a sequência');
  });
  it('falha incerta pede consulta, não reenvio', () => {
    expect(interpretarErroFiscal('timeout').passos.join(' ')).toContain('antes de qualquer novo envio');
  });
});
