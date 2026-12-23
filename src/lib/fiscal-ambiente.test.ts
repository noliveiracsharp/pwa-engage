import { describe, expect, it } from 'vitest';
import { ambienteFiscal, exigirAmbienteFiscal, rotuloAmbienteFiscal } from './fiscal-ambiente';

describe('ambiente de emissão fiscal', () => {
  it('identifica produção explicitamente como emissão real', () => {
    expect(rotuloAmbienteFiscal(exigirAmbienteFiscal('producao'))).toBe('Produção — notas reais');
  });
  it('identifica homologação explicitamente como teste', () => {
    expect(rotuloAmbienteFiscal(exigirAmbienteFiscal('homologacao'))).toBe('Homologação — notas de teste');
  });
  it.each([undefined, null, '', 'produção', 'desconhecido'])('não presume um ambiente para %s', valor => {
    expect(ambienteFiscal(valor)).toBeNull();
    expect(() => exigirAmbienteFiscal(valor)).toThrow('Não foi possível confirmar o ambiente fiscal');
  });
});