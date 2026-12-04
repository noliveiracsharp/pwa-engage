import { describe, expect, it } from 'vitest';
import { documentosFiscal, urlDocumentoFiscal } from './fiscal-documentos';

describe('documentos fiscais', () => {
  it('disponibiliza PDF e XML somente quando existem links válidos', () => {
    expect(documentosFiscal({ pdf_url: 'https://api.focusnfe.com.br/nota.pdf', xml_url: 'https://api.focusnfe.com.br/nota.xml' })).toEqual({ pdf: 'https://api.focusnfe.com.br/nota.pdf', xml: 'https://api.focusnfe.com.br/nota.xml' });
    expect(documentosFiscal({})).toEqual({ pdf: null, xml: null });
  });
  it('não permite execução de scripts ou links com credenciais', () => {
    for (const valor of ['javascript:alert(1)', 'data:text/html,test', '/nota.pdf', 'https://user:senha@example.com/nota.xml']) expect(urlDocumentoFiscal(valor)).toBeNull();
  });
});