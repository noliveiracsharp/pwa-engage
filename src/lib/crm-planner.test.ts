import { describe, expect, it } from 'vitest';
import { passaInatividade, telefoneContato } from './crm-planner';
import { proximoAniversario } from './crm-contatos';
describe('CRM e Planner', () => {
  it('30 dias: somente mais de 30, não exatamente 30', () => { expect(passaInatividade('2026-11-22','2026-12-22','30')).toBe(false); expect(passaInatividade('2026-11-21','2026-12-22','30')).toBe(true); });
  it('60 dias: somente mais de 60, não exatamente 60', () => { expect(passaInatividade('2026-10-23','2026-12-22','60')).toBe(false); expect(passaInatividade('2026-10-22','2026-12-22','60')).toBe(true); });
  it('nunca é separado de 30/60 e notas não devem inventar datas', () => { expect(passaInatividade(null,'2026-12-22','nunca')).toBe(true); expect(passaInatividade(null,'2026-12-22','30')).toBe(false); expect(passaInatividade('2026-12-21','2026-12-22','nunca')).toBe(false); });
  it('aniversários repetem no ano, 29/02 vira 28/02 só no ano não bissexto', () => { expect(proximoAniversario('1980-02-29','2027-01-01')).toBe('2027-02-28'); expect(proximoAniversario('1980-02-29','2028-01-01')).toBe('2028-02-29'); });
  it('telefone local e internacional para ações manuais', () => { expect(telefoneContato('(11) 99999-0000')).toBe('5511999990000'); expect(telefoneContato('+55 11 99999-0000')).toBe('5511999990000'); });
});
